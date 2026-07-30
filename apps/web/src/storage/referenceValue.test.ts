import type { CollapsedStorageSpan } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { readReference } from './referenceValue';

function span(encoding: CollapsedStorageSpan['encoding'], typeLabel: string): CollapsedStorageSpan {
  return {
    kind: 'collapsed',
    path: 'v',
    typeId: 't_v',
    typeLabel,
    startSlot: 1n,
    byteOffset: 0,
    numberOfBytes: 32n,
    encoding,
    reason: 'unsupported-encoding',
    declaringContract: null,
    astId: null,
  };
}

const word = (value: bigint) => value.toString(16).padStart(64, '0');

describe('readReference', () => {
  it('says a mapping head is reserved and has no value of its own', () => {
    const reading = readReference(span('mapping', 'mapping(address => uint256)'), null);
    expect(reading.eyebrow).toBe('RESERVED · mapping');
    expect(reading.measured).toBeNull();
    expect(reading.anomaly).toBe(false);
    expect(reading.sentence).toContain('keccak');
  });

  it('treats an all-zero mapping head as the expected reserved state', () => {
    expect(
      readReference(span('mapping', 'mapping(address => uint256)'), word(0n)).measured,
    ).toBeNull();
  });

  it('flags a nonzero mapping head as an anomaly rather than a value', () => {
    const reading = readReference(span('mapping', 'mapping(address => uint256)'), word(5n));
    expect(reading.anomaly).toBe(true);
    expect(reading.measured).toContain('0x');
    expect(reading.sentence).toContain('not written by the compiler');
  });

  it('reads a dynamic array head as its length', () => {
    const reading = readReference(span('dynamic_array', 'uint256[]'), word(3n));
    expect(reading.eyebrow).toBe('LENGTH · array');
    expect(reading.measured).toBe('length = 3');
    expect(reading.anomaly).toBe(false);
  });

  it('reads a short string from the head, where the data actually lives', () => {
    // 'hi' left-aligned, 2·len = 4 in the low byte.
    const short = `${Buffer.from('hi').toString('hex').padEnd(62, '0')}04`;
    const reading = readReference(span('bytes', 'string'), short);
    expect(reading.eyebrow).toBe('LENGTH + DATA · string');
    expect(reading.measured).toBe('"hi" · 2 bytes');
  });

  it('reads a long string head as a length marker only', () => {
    const reading = readReference(span('bytes', 'string'), word(97n));
    expect(reading.eyebrow).toBe('LENGTH · string');
    expect(reading.measured).toBe('48 bytes at keccak(slot)');
  });

  it('reads short bytes without pretending they are text', () => {
    const reading = readReference(span('bytes', 'bytes'), `${'ab'.repeat(2)}${'0'.repeat(58)}04`);
    expect(reading.eyebrow).toBe('LENGTH + DATA · bytes');
    expect(reading.measured).toBe('2 bytes in this slot');
  });

  it('says an invalid string encoding is invalid instead of guessing', () => {
    const reading = readReference(span('bytes', 'string'), word(3n));
    expect(reading.anomaly).toBe(true);
    expect(reading.measured).toContain('non-canonical');
  });

  it('has no measured value before anything is observed', () => {
    expect(readReference(span('dynamic_array', 'uint256[]'), null).measured).toBeNull();
  });
});
