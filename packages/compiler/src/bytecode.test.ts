import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BytecodeDecodeError, decodeInstructions } from './bytecode.ts';

describe('decodeInstructions goldens', () => {
  it('decodes PCs, opcodes, and PUSH immediates', () => {
    // PUSH1 0x01, PUSH1 0x02, ADD, PUSH0, SSTORE, STOP
    const instructions = decodeInstructions('600160020160005500'.replace('6000', '5f'));
    expect(instructions).toEqual([
      { index: 0, pc: 0, opcode: 'PUSH1', pushData: '01' },
      { index: 1, pc: 2, opcode: 'PUSH1', pushData: '02' },
      { index: 2, pc: 4, opcode: 'ADD', pushData: null },
      { index: 3, pc: 5, opcode: 'PUSH0', pushData: null },
      { index: 4, pc: 6, opcode: 'SSTORE', pushData: null },
      { index: 5, pc: 7, opcode: 'STOP', pushData: null },
    ]);
  });

  it('decodes PUSH32 with full 32-byte immediate and 0x prefix', () => {
    const data = 'ab'.repeat(32);
    const instructions = decodeInstructions(`0x7f${data}00`);
    expect(instructions[0]).toEqual({ index: 0, pc: 0, opcode: 'PUSH32', pushData: data });
    expect(instructions[1]).toEqual({ index: 1, pc: 33, opcode: 'STOP', pushData: null });
  });

  it('names cancun opcodes and DUP/SWAP families', () => {
    const instructions = decodeInstructions('5c5d5e80919f');
    expect(instructions.map((i) => i.opcode)).toEqual([
      'TLOAD',
      'TSTORE',
      'MCOPY',
      'DUP1',
      'SWAP2',
      'SWAP16',
    ]);
  });

  it('labels unassigned bytes as INVALID_0xNN instructions of size 1', () => {
    const instructions = decodeInstructions('0c00');
    expect(instructions[0]?.opcode).toBe('INVALID_0x0C');
    expect(instructions[1]?.opcode).toBe('STOP');
  });

  it('throws on truncated PUSH data', () => {
    expect(() => decodeInstructions('7fabcd')).toThrow(BytecodeDecodeError);
  });

  it('throws on malformed hex', () => {
    expect(() => decodeInstructions('60zz')).toThrow(BytecodeDecodeError);
    expect(() => decodeInstructions('600')).toThrow(BytecodeDecodeError);
  });
});

describe('decodeInstructions properties', () => {
  const opcodeByte = fc.integer({ min: 0, max: 255 });

  it('program counters are strictly monotonic and non-overlapping', () => {
    fc.assert(
      fc.property(fc.array(opcodeByte, { minLength: 1, maxLength: 200 }), (bytes) => {
        // Build valid bytecode: give every PUSHn its full immediate.
        const parts: string[] = [];
        for (const byte of bytes) {
          parts.push(byte.toString(16).padStart(2, '0'));
          if (byte >= 0x60 && byte <= 0x7f) parts.push('00'.repeat(byte - 0x5f));
        }
        const instructions = decodeInstructions(parts.join(''));
        for (let i = 1; i < instructions.length; i += 1) {
          const previous = instructions[i - 1];
          const current = instructions[i];
          if (!previous || !current) return false;
          const previousSize = 1 + (previous.pushData !== null ? previous.pushData.length / 2 : 0);
          if (current.pc !== previous.pc + previousSize) return false;
          if (current.index !== previous.index + 1) return false;
        }
        return true;
      }),
    );
  });
});
