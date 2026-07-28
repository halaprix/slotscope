import type { AssemblyInstruction } from '@slotscope/domain';

export class BytecodeDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BytecodeDecodeError';
  }
}

/** Cancun-era opcode names by byte. Unnamed bytes decode as INVALID_0xNN. */
const OPCODE_NAMES: Record<number, string> = {
  0x00: 'STOP',
  0x01: 'ADD',
  0x02: 'MUL',
  0x03: 'SUB',
  0x04: 'DIV',
  0x05: 'SDIV',
  0x06: 'MOD',
  0x07: 'SMOD',
  0x08: 'ADDMOD',
  0x09: 'MULMOD',
  0x0a: 'EXP',
  0x0b: 'SIGNEXTEND',
  0x10: 'LT',
  0x11: 'GT',
  0x12: 'SLT',
  0x13: 'SGT',
  0x14: 'EQ',
  0x15: 'ISZERO',
  0x16: 'AND',
  0x17: 'OR',
  0x18: 'XOR',
  0x19: 'NOT',
  0x1a: 'BYTE',
  0x1b: 'SHL',
  0x1c: 'SHR',
  0x1d: 'SAR',
  0x20: 'KECCAK256',
  0x30: 'ADDRESS',
  0x31: 'BALANCE',
  0x32: 'ORIGIN',
  0x33: 'CALLER',
  0x34: 'CALLVALUE',
  0x35: 'CALLDATALOAD',
  0x36: 'CALLDATASIZE',
  0x37: 'CALLDATACOPY',
  0x38: 'CODESIZE',
  0x39: 'CODECOPY',
  0x3a: 'GASPRICE',
  0x3b: 'EXTCODESIZE',
  0x3c: 'EXTCODECOPY',
  0x3d: 'RETURNDATASIZE',
  0x3e: 'RETURNDATACOPY',
  0x3f: 'EXTCODEHASH',
  0x40: 'BLOCKHASH',
  0x41: 'COINBASE',
  0x42: 'TIMESTAMP',
  0x43: 'NUMBER',
  0x44: 'PREVRANDAO',
  0x45: 'GASLIMIT',
  0x46: 'CHAINID',
  0x47: 'SELFBALANCE',
  0x48: 'BASEFEE',
  0x49: 'BLOBHASH',
  0x4a: 'BLOBBASEFEE',
  0x50: 'POP',
  0x51: 'MLOAD',
  0x52: 'MSTORE',
  0x53: 'MSTORE8',
  0x54: 'SLOAD',
  0x55: 'SSTORE',
  0x56: 'JUMP',
  0x57: 'JUMPI',
  0x58: 'PC',
  0x59: 'MSIZE',
  0x5a: 'GAS',
  0x5b: 'JUMPDEST',
  0x5c: 'TLOAD',
  0x5d: 'TSTORE',
  0x5e: 'MCOPY',
  0x5f: 'PUSH0',
  0xa0: 'LOG0',
  0xa1: 'LOG1',
  0xa2: 'LOG2',
  0xa3: 'LOG3',
  0xa4: 'LOG4',
  0xf0: 'CREATE',
  0xf1: 'CALL',
  0xf2: 'CALLCODE',
  0xf3: 'RETURN',
  0xf4: 'DELEGATECALL',
  0xf5: 'CREATE2',
  0xfa: 'STATICCALL',
  0xfd: 'REVERT',
  0xfe: 'INVALID',
  0xff: 'SELFDESTRUCT',
};

function opcodeName(byte: number): string {
  if (byte >= 0x60 && byte <= 0x7f) return `PUSH${byte - 0x5f}`;
  if (byte >= 0x80 && byte <= 0x8f) return `DUP${byte - 0x7f}`;
  if (byte >= 0x90 && byte <= 0x9f) return `SWAP${byte - 0x8f}`;
  return OPCODE_NAMES[byte] ?? `INVALID_0x${byte.toString(16).padStart(2, '0').toUpperCase()}`;
}

/**
 * Splits deployed bytecode into the executable code region and the trailing
 * solc metadata (CBOR blob + 2 length bytes). The length trailer is solc's
 * documented layout; when it does not fit, the object is treated as pure code.
 */
export function splitDeployedBytecode(objectHex: string): {
  codeHex: string;
  metadataHex: string;
} {
  const hex = objectHex.startsWith('0x') ? objectHex.slice(2) : objectHex;
  const totalBytes = hex.length / 2;
  if (totalBytes >= 2) {
    const cborLength = parseInt(hex.slice(-4), 16);
    if (Number.isFinite(cborLength) && cborLength + 2 <= totalBytes) {
      const codeBytes = totalBytes - cborLength - 2;
      return { codeHex: hex.slice(0, codeBytes * 2), metadataHex: hex.slice(codeBytes * 2) };
    }
  }
  return { codeHex: hex, metadataHex: '' };
}

/**
 * Decodes deployed bytecode hex into instructions: pc, opcode, and PUSHn
 * immediate data. Malformed hex or truncated PUSH data throws — a malformed
 * artifact must fail normalization, never render as a partial listing.
 */
export function decodeInstructions(
  objectHex: string,
  maxCount: number = Number.POSITIVE_INFINITY,
): AssemblyInstruction[] {
  const hex = objectHex.startsWith('0x') ? objectHex.slice(2) : objectHex;
  if (hex.length % 2 !== 0 || /[^0-9a-fA-F]/.test(hex)) {
    throw new BytecodeDecodeError(`malformed bytecode hex (length ${hex.length})`);
  }
  const instructions: AssemblyInstruction[] = [];
  let pc = 0;
  let index = 0;
  const totalBytes = hex.length / 2;
  while (pc < totalBytes && index < maxCount) {
    const byte = parseInt(hex.slice(pc * 2, pc * 2 + 2), 16);
    let pushData: string | null = null;
    let size = 1;
    if (byte >= 0x60 && byte <= 0x7f) {
      const dataBytes = byte - 0x5f;
      if (pc + 1 + dataBytes > totalBytes) {
        throw new BytecodeDecodeError(
          `truncated ${opcodeName(byte)} at pc ${pc}: needs ${dataBytes} data bytes`,
        );
      }
      pushData = hex.slice((pc + 1) * 2, (pc + 1 + dataBytes) * 2);
      size = 1 + dataBytes;
    }
    instructions.push({ index, pc, opcode: opcodeName(byte), pushData });
    pc += size;
    index += 1;
  }
  return instructions;
}
