import { describe, expect, it } from 'vitest';
import { encodeCall } from './abi.ts';
import { decodeEventLog, type AbiEvent } from './logs.ts';
import { deployContract, fn } from './testing.ts';

const SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

contract Emits {
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Note(string message); // dynamic non-indexed: decode must refuse
    event Ping();

    function transfer() external {
        emit Transfer(address(0xAA), address(0xBB), 42);
    }
    function note() external { emit Note("hello"); }
    function ping() external { emit Ping(); }
}
`;

const EVENTS: AbiEvent[] = [
  {
    type: 'event',
    name: 'Transfer',
    inputs: [
      { name: 'from', type: 'address', indexed: true },
      { name: 'to', type: 'address', indexed: true },
      { name: 'value', type: 'uint256', indexed: false },
    ],
  },
  { type: 'event', name: 'Note', inputs: [{ name: 'message', type: 'string', indexed: false }] },
  { type: 'event', name: 'Ping', inputs: [] },
];

async function emitted(name: string) {
  const { executor, address } = await deployContract(SOURCE, 'Emits');
  const result = await executor.call(
    { toHex: address, dataHex: encodeCall(fn(name), []) },
    { captureTrace: true },
  );
  expect(result.success).toBe(true);
  expect(result.logs).not.toBeNull();
  return result.logs!;
}

describe('event/log observations (V5, ADR 0004 §4)', () => {
  it('captures topics and data from real operands and decodes a matching event', async () => {
    const logs = await emitted('transfer');
    expect(logs).toHaveLength(1);
    const decoded = decodeEventLog(EVENTS, logs[0]!)!;
    expect(decoded.name).toBe('Transfer');
    expect(decoded.fields.map((field) => field.display)).toEqual([
      '0x00000000000000000000000000000000000000aa',
      '0x00000000000000000000000000000000000000bb',
      '42',
    ]);
    expect(logs[0]!.stepIndex).toBeGreaterThan(0);
  });

  it('refuses to decode dynamic non-indexed params — raw form instead of a guess', async () => {
    const logs = await emitted('note');
    expect(logs).toHaveLength(1);
    expect(decodeEventLog(EVENTS, logs[0]!)).toBeNull();
    expect(logs[0]!.topicsHex).toHaveLength(1); // topic0 only
  });

  it('decodes a zero-arg event by its topic0 alone', async () => {
    const logs = await emitted('ping');
    const decoded = decodeEventLog(EVENTS, logs[0]!)!;
    expect(decoded.name).toBe('Ping');
    expect(decoded.fields).toHaveLength(0);
  });
});
