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

  it('reports an undeclared custom error as its honest selector, never a guess', async () => {
    const forensics = await failedCall('customErr');
    expect(forensics.kind).toBe('custom-error');
    expect(forensics.decoded).toMatch(/^unknown error selector 0x[0-9a-f]{8}$/);
    // The raw data stays available for inspection.
    expect(forensics.returnDataHex.length).toBeGreaterThan(8);
  });

  it('names a custom error when its declaration is in the supplied ABI', async () => {
    const { executor, address } = await deployContract(SOURCE, 'Reverts');
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('customErr'), []) },
      { captureTrace: true },
    );
    const forensics = analyzeRevert(result.steps, result.returnDataHex, result.errorMessage, [
      { type: 'error', name: 'Custom', inputs: [{ name: 'code', type: 'uint256' }] },
    ]);
    expect(forensics.decoded).toBe('custom error Custom(uint256)');
  });

  it('classifies a malformed Error(string) payload as raw, not as a reason', () => {
    // Error selector with offset 0 (non-canonical) — no reason may be shown.
    const step = { stepIndex: 0, frameId: 0, pc: 0, opcode: 'REVERT', gasLeft: 0n, depth: 0 };
    const malformed = '08c379a0' + '0'.repeat(64) + '0'.repeat(64);
    const forensics = analyzeRevert([step], malformed, null);
    expect(forensics.kind).toBe('raw');
    expect(forensics.decoded).toBeNull();
  });

  it('attributes the failure to the LAST step, not an earlier caught revert', () => {
    const early = { stepIndex: 1, frameId: 1, pc: 9, opcode: 'REVERT', gasLeft: 5n, depth: 1 };
    const terminal = { stepIndex: 7, frameId: 0, pc: 42, opcode: 'INVALID', gasLeft: 0n, depth: 0 };
    const forensics = analyzeRevert([early, terminal], '', 'invalid opcode');
    expect(forensics.kind).toBe('halt');
    expect(forensics.step?.opcode).toBe('INVALID');
  });

  it('classifies a bare revert() as empty returndata', async () => {
    const forensics = await failedCall('bareRevert');
    expect(forensics.kind).toBe('empty');
    expect(forensics.decoded).toBeNull();
  });
});
