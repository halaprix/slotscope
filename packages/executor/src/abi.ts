/**
 * Minimal ABI codec for v0.2 call forms: static types only (uintN, intN,
 * bool, address, bytesN). Anything else is an explicit AbiUnsupportedError —
 * the UI shows why a form is disabled instead of guessing an encoding.
 */
import { keccak_256 } from '@noble/hashes/sha3.js';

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
  return [...digest.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');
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
    return parsed.toString(16).padStart(64, '0');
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
    return twos.toString(16).padStart(64, '0');
  }
  if (type === 'bool') {
    if (value !== 'true' && value !== 'false') {
      throw new AbiValueError(`"${value}" is not a bool (use true or false)`);
    }
    return (value === 'true' ? 1n : 0n).toString(16).padStart(64, '0');
  }
  if (type === 'address') {
    const hex = value.startsWith('0x') ? value.slice(2) : value;
    if (!/^[0-9a-fA-F]{40}$/.test(hex)) {
      throw new AbiValueError(`"${value}" is not a 20-byte address`);
    }
    return hex.toLowerCase().padStart(64, '0');
  }
  const bytesMatch = BYTES_N.exec(type);
  if (bytesMatch !== null) {
    const size = parseInt(bytesMatch[1]!, 10);
    const hex = value.startsWith('0x') ? value.slice(2) : value;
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

/** Decode static return words into display strings; raw hex on anything else. */
export function decodeOutputs(fn: AbiFunction, returnDataHex: string): DecodedValue[] {
  const decoded: DecodedValue[] = [];
  for (const [index, output] of fn.outputs.entries()) {
    const wordHex = returnDataHex.slice(index * 64, (index + 1) * 64);
    if (wordHex.length < 64 || !isSupportedStaticType(output.type)) {
      decoded.push({ type: output.type, display: `0x${returnDataHex}` });
      continue;
    }
    const value = BigInt(`0x${wordHex}`);
    if (UINT.test(output.type)) {
      decoded.push({ type: output.type, display: value.toString(10) });
    } else if (INT.test(output.type)) {
      // solc sign-extends intN into the full 256-bit word.
      const asSigned = value >= 1n << 255n ? value - TWO_POW_256 : value;
      decoded.push({ type: output.type, display: asSigned.toString(10) });
    } else if (output.type === 'bool') {
      decoded.push({ type: output.type, display: value === 0n ? 'false' : 'true' });
    } else if (output.type === 'address') {
      decoded.push({ type: output.type, display: `0x${wordHex.slice(24)}` });
    } else {
      decoded.push({ type: output.type, display: `0x${wordHex}` });
    }
  }
  return decoded;
}
