/**
 * Revert forensics v1 (ADR 0004 §4): pure, post-hoc classification of a
 * failed call from Layer-1 facts — the recorded steps and returndata. No
 * guessing: an unknown selector stays a selector, unparseable data stays raw.
 */
import { keccak_256 } from '@noble/hashes/sha3.js';
import type { ExecutionStep } from '@slotscope/domain';
import { bytesToHex, hexToBytes, trimHexZeros, wordToBigInt } from '@slotscope/domain';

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
  // Canonical abi.encode(string) ONLY: offset must be exactly 0x20 —
  // anything else is not solc's Error(string) shape and claiming a reason
  // from it (even an empty one) would be a fabrication.
  if (argsHex.length < 128) return null;
  const offset = Number(wordToBigInt(argsHex.slice(0, 64)));
  if (offset !== 32) return null;
  const length = Number(wordToBigInt(argsHex.slice(64, 128)));
  if (!Number.isSafeInteger(length)) return null;
  // Canonical shape exactly: data padded up to a word boundary, all-zero
  // padding, nothing after. Anything else is not solc's Error(string).
  const paddedChars = Math.ceil((length * 2) / 64) * 64;
  if (argsHex.length !== 128 + paddedChars) return null;
  const padding = argsHex.slice(128 + length * 2);
  if (!/^0*$/.test(padding)) return null;
  return new TextDecoder().decode(hexToBytes(argsHex.slice(128, 128 + length * 2)));
}

/** ABI custom-error declarations, for honest selector naming. */
export interface AbiError {
  readonly type: 'error';
  readonly name: string;
  readonly inputs: readonly { readonly name: string; readonly type: string }[];
}

function errorSelector(declaration: AbiError): string {
  const signature = `${declaration.name}(${declaration.inputs.map((input) => input.type).join(',')})`;
  return bytesToHex(keccak_256(new TextEncoder().encode(signature))).slice(0, 8);
}

export function analyzeRevert(
  steps: readonly ExecutionStep[],
  returnDataHex: string,
  errorMessage: string | null,
  abiErrors: readonly AbiError[] = [],
): RevertForensics {
  // The terminal cause is the LAST executed step. A REVERT earlier in the
  // trace may have been caught by an outer frame — attributing the final
  // failure to it would be wrong when the outer frame later halts.
  const lastStep = steps[steps.length - 1] ?? null;
  if (lastStep === null || lastStep.opcode !== 'REVERT') {
    return { kind: 'halt', decoded: errorMessage, returnDataHex, step: lastStep };
  }
  const revertStep = lastStep;

  if (returnDataHex.length === 0) {
    return { kind: 'empty', decoded: null, returnDataHex, step: revertStep };
  }

  const selector = returnDataHex.slice(0, 8);
  const argsHex = returnDataHex.slice(8);
  if (selector === ERROR_SELECTOR) {
    const text = decodeAbiString(argsHex);
    // A malformed standard-Error payload is NOT a custom error — it wears
    // the Error(string) selector with a broken body. Raw, honestly.
    return text !== null
      ? { kind: 'error-string', decoded: text, returnDataHex, step: revertStep }
      : { kind: 'raw', decoded: null, returnDataHex, step: revertStep };
  }
  if (selector === PANIC_SELECTOR) {
    if (argsHex.length !== 64) {
      return { kind: 'raw', decoded: null, returnDataHex, step: revertStep };
    }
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
    const declared = abiErrors.find((candidate) => errorSelector(candidate) === selector);
    return {
      kind: 'custom-error',
      decoded:
        declared !== undefined
          ? `custom error ${declared.name}(${declared.inputs.map((input) => input.type).join(',')})`
          : `unknown error selector 0x${selector}`,
      returnDataHex,
      step: revertStep,
    };
  }
  return { kind: 'raw', decoded: null, returnDataHex, step: revertStep };
}
