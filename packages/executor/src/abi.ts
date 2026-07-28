/**
 * Minimal ABI codec for v0.2 call forms: static types only (uintN, intN,
 * bool, address, bytesN). Anything else is an explicit AbiUnsupportedError —
 * the UI shows why a form is disabled instead of guessing an encoding.
 */
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, padWord, strip0x, toWordHex } from '@slotscope/domain';

export interface AbiParameter {
  readonly name: string;
  readonly type: string;
}

export interface AbiFunction {
  readonly type: 'function';
  readonly name: string;
  readonly inputs: readonly AbiParameter[];
  readonly outputs: readonly AbiParameter[];
  readonly stateMutability: string;
}

export class AbiUnsupportedError extends Error {
  constructor(type: string) {
    super(`ABI type "${type}" is not supported in v0.2 call forms (static types only)`);
    this.name = 'AbiUnsupportedError';
  }
}

export class AbiValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AbiValueError';
  }
}

const UINT = /^uint(\d+)?$/;
const INT = /^int(\d+)?$/;
const BYTES_N = /^bytes(\d+)$/;

export function isSupportedStaticType(type: string): boolean {
  return (
    UINT.test(type) || INT.test(type) || type === 'bool' || type === 'address' || BYTES_N.test(type)
  );
}

export function functionSignature(fn: AbiFunction): string {
  return `${fn.name}(${fn.inputs.map((input) => input.type).join(',')})`;
}

export function selectorHex(signature: string): string {
  const digest = keccak_256(new TextEncoder().encode(signature));
  return bytesToHex(digest.slice(0, 4));
}

const TWO_POW_256 = 1n << 256n;

function encodeWordFor(type: string, raw: string): string {
  const value = raw.trim();
  const uintMatch = UINT.exec(type);
  if (uintMatch !== null) {
    const bits = BigInt(uintMatch[1] ?? '256');
    let parsed: bigint;
    try {
      parsed = BigInt(value);
    } catch {
      throw new AbiValueError(`"${value}" is not an integer`);
    }
    if (parsed < 0n || parsed >= 1n << bits) {
      throw new AbiValueError(`${value} is out of range for ${type}`);
    }
    return toWordHex(parsed);
  }
  const intMatch = INT.exec(type);
  if (intMatch !== null) {
    const bits = BigInt(intMatch[1] ?? '256');
    let parsed: bigint;
    try {
      parsed = BigInt(value);
    } catch {
      throw new AbiValueError(`"${value}" is not an integer`);
    }
    const limit = 1n << (bits - 1n);
    if (parsed < -limit || parsed >= limit) {
      throw new AbiValueError(`${value} is out of range for ${type}`);
    }
    const twos = parsed < 0n ? TWO_POW_256 + parsed : parsed;
    return toWordHex(twos);
  }
  if (type === 'bool') {
    if (value !== 'true' && value !== 'false') {
      throw new AbiValueError(`"${value}" is not a bool (use true or false)`);
    }
    return toWordHex(value === 'true' ? 1n : 0n);
  }
  if (type === 'address') {
    const hex = strip0x(value);
    if (!/^[0-9a-fA-F]{40}$/.test(hex)) {
      throw new AbiValueError(`"${value}" is not a 20-byte address`);
    }
    return padWord(hex.toLowerCase());
  }
  const bytesMatch = BYTES_N.exec(type);
  if (bytesMatch !== null) {
    const size = parseInt(bytesMatch[1]!, 10);
    const hex = strip0x(value);
    if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length !== size * 2) {
      throw new AbiValueError(`"${value}" is not ${size} bytes of hex`);
    }
    return hex.toLowerCase().padEnd(64, '0');
  }
  throw new AbiUnsupportedError(type);
}

/** selector + encoded static args (hex, no 0x). */
export function encodeCall(fn: AbiFunction, values: readonly string[]): string {
  if (values.length !== fn.inputs.length) {
    throw new AbiValueError(`expected ${fn.inputs.length} values, got ${values.length}`);
  }
  const words = fn.inputs.map((input, index) => encodeWordFor(input.type, values[index]!));
  return selectorHex(functionSignature(fn)) + words.join('');
}

export interface DecodedValue {
  readonly type: string;
  readonly display: string;
}

/**
 * Is this 32-byte word a CANONICAL encoding of the static type? Assembly can
 * emit any bits under any signature; presenting a noncanonical word as a
 * decoded value would fabricate meaning (bool 2 is not "true").
 */
export function isCanonicalStaticWord(type: string, wordHex: string): boolean {
  if (wordHex.length !== 64) return false;
  const value = BigInt(`0x${wordHex}`);
  const uintMatch = UINT.exec(type);
  if (uintMatch !== null) {
    const bits = BigInt(uintMatch[1] ?? '256');
    return value < 1n << bits;
  }
  const intMatch = INT.exec(type);
  if (intMatch !== null) {
    const bits = BigInt(intMatch[1] ?? '256');
    if (bits === 256n) return true;
    // Upper bits must all equal the sign bit (canonical sign extension).
    const signBit = (value >> (bits - 1n)) & 1n;
    const upper = value >> bits;
    const mask = (1n << (256n - bits)) - 1n;
    return signBit === 0n ? upper === 0n : upper === mask;
  }
  if (type === 'bool') return value === 0n || value === 1n;
  if (type === 'address') return value < 1n << 160n;
  const bytesMatch = BYTES_N.exec(type);
  if (bytesMatch !== null) {
    const size = parseInt(bytesMatch[1]!, 10);
    // Left-aligned: everything after the declared width must be zero.
    return /^0*$/.test(wordHex.slice(size * 2));
  }
  return false;
}

/** One static 32-byte word rendered for humans (shared by returns/events). */
export function displayStaticWord(type: string, wordHex: string): string {
  const value = BigInt(`0x${wordHex}`);
  if (UINT.test(type)) return value.toString(10);
  if (INT.test(type)) {
    // solc sign-extends intN into the full 256-bit word.
    const asSigned = value >= 1n << 255n ? value - TWO_POW_256 : value;
    return asSigned.toString(10);
  }
  if (type === 'bool') return value === 0n ? 'false' : 'true';
  if (type === 'address') return `0x${wordHex.slice(24)}`;
  return `0x${wordHex}`;
}

/** Decode static return words into display strings; raw hex on anything else. */
export function decodeOutputs(fn: AbiFunction, returnDataHex: string): DecodedValue[] {
  const decoded: DecodedValue[] = [];
  for (const [index, output] of fn.outputs.entries()) {
    const wordHex = returnDataHex.slice(index * 64, (index + 1) * 64);
    if (wordHex.length < 64 || !isSupportedStaticType(output.type)) {
      decoded.push({ type: output.type, display: `0x${returnDataHex}` });
      continue;
    }
    decoded.push({ type: output.type, display: displayStaticWord(output.type, wordHex) });
  }
  return decoded;
}
