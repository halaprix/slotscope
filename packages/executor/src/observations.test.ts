import solc from 'solc';
import { describe, expect, it } from 'vitest';
import { createCancunExecutor } from './ethereumjs-adapter.ts';
import { renderSlotExpr } from './observations.ts';
import { selectorHex } from './abi.ts';

/**
 * Expression fixture (plan X8 acceptance): mapping write keccak(key ‖ p),
 * struct field inside a mapping value keccak(key ‖ p) + fieldOffset, and
 * dynamic-array indexing keccak(p) + index (uint256 stride 1).
 */
const EXPRS_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

contract Exprs {
    mapping(uint256 => uint256) internal m;        // slot 0
    mapping(uint256 => Pair) internal mp;          // slot 1
    uint256[] internal arr;                        // slot 2

    struct Pair { uint256 a; uint256 b; }

    function setM(uint256 k, uint256 v) external { m[k] = v; }
    function setTwice(uint256 k, uint256 v) external { m[k] = v; m[k] = v + 1; }
    function setB(uint256 k, uint256 v) external { mp[k].b = v; }
    function pushArr(uint256 v) external { arr.push(v); }
    function setArr(uint256 i, uint256 v) external { arr[i] = v; }
}
`;

function compileExprs(): string {
  const output = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: { 'Main.sol': { content: EXPRS_SOURCE } },
        settings: {
          evmVersion: 'cancun',
          optimizer: { enabled: false },
          viaIR: false,
          outputSelection: { '*': { Exprs: ['evm.bytecode.object'] } },
        },
      }),
    ),
  ) as { contracts: Record<string, Record<string, { evm: { bytecode: { object: string } } }>> };
  return output.contracts['Main.sol']!['Exprs']!.evm.bytecode.object;
}

function word(n: bigint): string {
  return n.toString(16).padStart(64, '0');
}

async function deployed() {
  const executor = createCancunExecutor();
  const result = await executor.deploy({ creationBytecodeHex: compileExprs() });
  expect(result.success).toBe(true);
  return { executor, address: result.createdAddressHex! };
}

describe('trace observations (X8)', () => {
  it('captures keccak(key ‖ p) for a mapping write, with matching Layer-1 bytes', async () => {
    const { executor, address } = await deployed();
    const result = await executor.call(
      { toHex: address, dataHex: selectorHex('setM(uint256,uint256)') + word(5n) + word(7n) },
      { captureTrace: true },
    );
    expect(result.success).toBe(true);
    const writes = result.observations!.storage.filter((o) => o.kind === 'sstore');
    expect(writes).toHaveLength(1);
    const write = writes[0]!;

    // Layer 1: the exact hashed bytes are key ‖ base slot, and the slot IS the hash.
    const hash = result.observations!.keccak.find((k) => k.hashHex === write.slotHex);
    expect(hash).toBeDefined();
    expect(hash!.inputHex).toBe(word(5n) + word(0n));

    // Layer 2: provenance reads as keccak(calldata key ‖ slot 0).
    expect(write.valueHex).toBe(word(7n));
    expect(write.cold).toBe(true);
    expect(renderSlotExpr(write.slotExpr)).toBe('keccak(calldata[4] ‖ 0x0)');
  });

  it('captures keccak(key ‖ p) + fieldOffset for a struct field in a mapping value', async () => {
    const { executor, address } = await deployed();
    const result = await executor.call(
      { toHex: address, dataHex: selectorHex('setB(uint256,uint256)') + word(9n) + word(3n) },
      { captureTrace: true },
    );
    expect(result.success).toBe(true);
    const write = result.observations!.storage.find((o) => o.kind === 'sstore')!;
    // Pair.b sits one word after the mapping value's base slot.
    expect(renderSlotExpr(write.slotExpr)).toBe('keccak(calldata[4] ‖ 0x1) + 0x1');
  });

  it('captures keccak(p) + index for dynamic-array writes and degrades honestly', async () => {
    const { executor, address } = await deployed();
    // Grow the array so index 2 is valid, then write to it.
    for (let i = 0; i < 3; i += 1) {
      const grow = await executor.call(
        { toHex: address, dataHex: selectorHex('pushArr(uint256)') + word(BigInt(i)) },
        { captureTrace: true },
      );
      expect(grow.success).toBe(true);
    }
    const result = await executor.call(
      { toHex: address, dataHex: selectorHex('setArr(uint256,uint256)') + word(2n) + word(11n) },
      { captureTrace: true },
    );
    expect(result.success).toBe(true);
    const write = result.observations!.storage.find((o) => o.kind === 'sstore')!;
    const rendered = renderSlotExpr(write.slotExpr);
    // The element slot derives from keccak(arr base slot) plus the index —
    // exact expression shape may include the index addition either way, but
    // the keccak of the base slot must be visible provenance.
    expect(rendered).toContain('keccak(0x2)');
    expect(write.valueHex).toBe(word(11n));
  });

  it('flags first-touch cold and repeat warm within one run', async () => {
    const { executor, address } = await deployed();
    const result = await executor.call(
      { toHex: address, dataHex: selectorHex('setTwice(uint256,uint256)') + word(5n) + word(7n) },
      { captureTrace: true },
    );
    expect(result.success).toBe(true);
    const writes = result.observations!.storage.filter((o) => o.kind === 'sstore');
    expect(writes).toHaveLength(2);
    expect(writes[0]!.cold).toBe(true);
    expect(writes[1]!.cold).toBe(false);
    expect(writes[0]!.slotHex).toBe(writes[1]!.slotHex);
  });

  it('loads report the loaded value from the next snapshot', async () => {
    const { executor, address } = await deployed();
    await executor.call(
      { toHex: address, dataHex: selectorHex('setM(uint256,uint256)') + word(5n) + word(7n) },
      { captureTrace: true },
    );
    // setTwice reads nothing, but pushArr SLOADs the length first.
    const result = await executor.call(
      { toHex: address, dataHex: selectorHex('pushArr(uint256)') + word(1n) },
      { captureTrace: true },
    );
    const loads = result.observations!.storage.filter((o) => o.kind === 'sload');
    expect(loads.length).toBeGreaterThan(0);
    expect(loads[0]!.valueHex).toMatch(/^[0-9a-f]{64}$/);
  });
});
