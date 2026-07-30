import { encodeCall } from '@slotscope/executor';
import { deployContract, fn } from '@slotscope/executor/testing';
import { resolveAccesses } from '@slotscope/semantics';
import { describe, expect, it } from 'vitest';
import { buildDerivedChildren } from './derivedRows';

/** Slots 0..3 are declared; every entry the calls touch is derived. */
const SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

contract Derived {
    uint256 internal counter;                                            // slot 0
    mapping(address => uint256) internal balances;                       // slot 1
    mapping(address => mapping(address => uint256)) internal allowance;  // slot 2
    uint256[] internal history;                                          // slot 3

    function bump() external { counter += 1; }
    function set(address who, uint256 v) external { balances[who] = v; }
    function read(address who) external returns (uint256) { counter = balances[who]; return counter; }
    function approve(address o, address s, uint256 v) external { allowance[o][s] = v; }
    function push(uint256 v) external { history.push(v); }
}
`;

const WHO = `0x${'aa'.repeat(20)}`;
const OTHER = `0x${'bb'.repeat(20)}`;
const DECLARED = new Set(['0', '1', '2', '3']);

async function run(name: string, types: string[], args: string[]) {
  const { executor, address, layout } = await deployContract(SOURCE, 'Derived');
  const result = await executor.call(
    { toHex: address, dataHex: encodeCall(fn(name, types), args) },
    { captureTrace: true },
  );
  expect(result.success).toBe(true);
  const resolutions = resolveAccesses(result.observations!, layout);
  return buildDerivedChildren(result.observations!, resolutions, DECLARED);
}

describe('buildDerivedChildren', () => {
  it('writes a mapping entry as keccak(key, base) under its declared head', async () => {
    const { byParentSlot, orphans } = await run('set', ['address', 'uint256'], [WHO, '42']);
    expect(orphans).toEqual([]);
    const children = byParentSlot.get('1');
    expect(children).toHaveLength(1);
    expect(children![0]!.rail).toBe('keccak(0xaaaaaa…, 1)');
    expect(children![0]!.title).toBe(`balances[${WHO}]`);
    expect(children![0]!.valueDisplay).toBe('42');
    expect(children![0]!.status).toBe('exact');
    expect(children![0]!.readOnly).toBe(false);
  });

  it('never treats a declared slot as a derived child', async () => {
    const { byParentSlot, orphans } = await run('bump', [], []);
    expect(byParentSlot.size).toBe(0);
    expect(orphans).toEqual([]);
  });

  it('shows a nested mapping hop as a nested derivation', async () => {
    const { byParentSlot } = await run(
      'approve',
      ['address', 'address', 'uint256'],
      [WHO, OTHER, '7'],
    );
    const children = byParentSlot.get('2');
    expect(children).toHaveLength(1);
    // The inner hash is itself hashed: the rail shows both hops.
    expect(children![0]!.rail).toBe('keccak(0xbbbbbb…, keccak(0xaaaaaa…, 2))');
    expect(children![0]!.title).toBe(`allowance[${WHO}][${OTHER}]`);
  });

  it('attaches an array element to its length head', async () => {
    const { byParentSlot } = await run('push', ['uint256'], ['9']);
    const children = byParentSlot.get('3');
    expect(children).toHaveLength(1);
    expect(children![0]!.rail).toBe('keccak(3)');
    expect(children![0]!.valueDisplay).toBe('9');
  });

  it('marks an entry that was only read', async () => {
    const { byParentSlot } = await run('read', ['address'], [WHO]);
    const children = byParentSlot.get('1');
    expect(children).toHaveLength(1);
    expect(children![0]!.readOnly).toBe(true);
  });
});
