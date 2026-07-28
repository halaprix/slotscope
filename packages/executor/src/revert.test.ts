import { describe, expect, it } from 'vitest';
import { encodeCall } from './abi.ts';
import { analyzeRevert } from './revert.ts';
import { deployContract, fn } from './testing.ts';

const SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

contract Reverts {
    error Custom(uint256 code);
    uint256[] internal arr;

    function requireMsg() external pure { require(false, "nope"); }
    function assertFail() external pure { assert(false); }
    function popEmpty() external { arr.pop(); }
    function customErr() external pure { revert Custom(7); }
    function bareRevert() external pure { revert(); }
}
`;

async function failedCall(name: string) {
  const { executor, address } = await deployContract(SOURCE, 'Reverts');
  const result = await executor.call(
    { toHex: address, dataHex: encodeCall(fn(name), []) },
    { captureTrace: true },
  );
  expect(result.success).toBe(false);
  return analyzeRevert(result.steps, result.returnDataHex, result.errorMessage);
}

describe('revert forensics v1 (ADR 0004 §4)', () => {
  it('decodes Error(string) with the exact reason and the reverting step', async () => {
    const forensics = await failedCall('requireMsg');
    expect(forensics.kind).toBe('error-string');
    expect(forensics.decoded).toBe('nope');
    expect(forensics.step?.opcode).toBe('REVERT');
  });

  it('decodes assert(false) as Panic(0x1) with its meaning', async () => {
    const forensics = await failedCall('assertFail');
    expect(forensics.kind).toBe('panic');
    expect(forensics.decoded).toContain('0x1');
    expect(forensics.decoded).toContain('assert');
  });

  it('decodes pop() on empty as Panic(0x31)', async () => {
    const forensics = await failedCall('popEmpty');
    expect(forensics.decoded).toContain('0x31');
  });

  it('reports an unknown custom error as its honest selector, never a guess', async () => {
    const forensics = await failedCall('customErr');
    expect(forensics.kind).toBe('custom-error');
    expect(forensics.decoded).toMatch(/^custom error selector 0x[0-9a-f]{8}$/);
    // The raw data stays available for inspection.
    expect(forensics.returnDataHex.length).toBeGreaterThan(8);
  });

  it('classifies a bare revert() as empty returndata', async () => {
    const forensics = await failedCall('bareRevert');
    expect(forensics.kind).toBe('empty');
    expect(forensics.decoded).toBeNull();
  });
});
