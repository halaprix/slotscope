/**
 * Revert forensics v1 (ADR 0004 §4): pure, post-hoc classification of a
 * failed call from Layer-1 facts — the recorded steps and returndata. No
 * guessing: an unknown selector stays a selector, unparseable data stays raw.
 */
import type { ExecutionStep } from '@slotscope/domain';
import { hexToBytes, trimHexZeros, wordToBigInt } from '@slotscope/domain';

export type RevertKind = 'error-string' | 'panic' | 'custom-error' | 'raw' | 'empty' | 'halt';

export interface RevertForensics {
  readonly kind: RevertKind;
  /** Human-readable decode when the data grounds one; null otherwise. */
  readonly decoded: string | null;
  readonly returnDataHex: string;
  /** The reverting step (last REVERT), or the final step for other halts. */
  readonly step: ExecutionStep | null;
}

const ERROR_SELECTOR = '08c379a0';
const PANIC_SELECTOR = '4e487b71';

/** solc panic codes (Solidity docs §control-structures, cancun era). */
const PANIC_MEANINGS: Record<string, string> = {
  '0x0': 'generic compiler panic',
  '0x1': 'assert(false)',
  '0x11': 'arithmetic overflow or underflow',
  '0x12': 'division or modulo by zero',
  '0x21': 'invalid enum conversion',
  '0x22': 'corrupted storage byte array encoding',
  '0x31': 'pop() on an empty array',
  '0x32': 'array index out of bounds',
  '0x41': 'allocation of too much memory',
  '0x51': 'call to an uninitialized internal function',
};

function decodeAbiString(argsHex: string): string | null {
  // abi.encode(string): 32-byte offset, then 32-byte length, then bytes.
  if (argsHex.length < 128) return null;
  const offset = Number(wordToBigInt(argsHex.slice(0, 64)));
  const lengthPos = offset * 2;
  if (!Number.isSafeInteger(offset) || argsHex.length < lengthPos + 64) return null;
  const length = Number(wordToBigInt(argsHex.slice(lengthPos, lengthPos + 64)));
  const dataPos = lengthPos + 64;
  if (!Number.isSafeInteger(length) || argsHex.length < dataPos + length * 2) return null;
  return new TextDecoder().decode(hexToBytes(argsHex.slice(dataPos, dataPos + length * 2)));
}

export function analyzeRevert(
  steps: readonly ExecutionStep[],
  returnDataHex: string,
  errorMessage: string | null,
): RevertForensics {
  let revertStep: ExecutionStep | null = null;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    if (steps[i]!.opcode === 'REVERT') {
      revertStep = steps[i]!;
      break;
    }
  }
  const lastStep = steps[steps.length - 1] ?? null;

  if (revertStep === null) {
    // Not a REVERT: out of gas, invalid opcode, stack error — report the
    // EVM's own message and the last executed step.
    return {
      kind: 'halt',
      decoded: errorMessage,
      returnDataHex,
      step: lastStep,
    };
  }

  if (returnDataHex.length === 0) {
    return { kind: 'empty', decoded: null, returnDataHex, step: revertStep };
  }

  const selector = returnDataHex.slice(0, 8);
  const argsHex = returnDataHex.slice(8);
  if (selector === ERROR_SELECTOR) {
    const text = decodeAbiString(argsHex);
    if (text !== null) {
      return { kind: 'error-string', decoded: text, returnDataHex, step: revertStep };
    }
  }
  if (selector === PANIC_SELECTOR && argsHex.length === 64) {
    const code = `0x${trimHexZeros(argsHex)}`;
    const meaning = PANIC_MEANINGS[code];
    return {
      kind: 'panic',
      decoded: `Panic(${code})${meaning === undefined ? '' : ` — ${meaning}`}`,
      returnDataHex,
      step: revertStep,
    };
  }
  if (returnDataHex.length >= 8) {
    return {
      kind: 'custom-error',
      decoded: `custom error selector 0x${selector}`,
      returnDataHex,
      step: revertStep,
    };
  }
  return { kind: 'raw', decoded: null, returnDataHex, step: revertStep };
}
