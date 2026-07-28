import { describe, expect, it } from 'vitest';
import { Utf8IndexMap } from './text-index.ts';

describe('Utf8IndexMap', () => {
  it('is the identity for pure ASCII', () => {
    const map = new Utf8IndexMap('contract A {}');
    expect(map.byteLength).toBe(13);
    expect(map.codeUnitLength).toBe(13);
    expect(map.toCodeUnit(5)).toBe(5);
    expect(map.toByteOffset(5)).toBe(5);
  });

  it('maps multi-byte characters (2- and 3-byte UTF-8)', () => {
    // 'ż' = 2 bytes/1 unit, 'ó' = 2/1, 'ł' = 2/1, 'ć' = 2/1
    const map = new Utf8IndexMap('żółć X');
    expect(map.byteLength).toBe(10);
    expect(map.codeUnitLength).toBe(6);
    expect(map.toByteOffset(0)).toBe(0);
    expect(map.toByteOffset(4)).toBe(8); // the space
    expect(map.toCodeUnit(8)).toBe(4);
    expect(map.toCodeUnit(9)).toBe(5); // 'X'
  });

  it('maps astral characters (4-byte UTF-8, surrogate pairs)', () => {
    const map = new Utf8IndexMap('a💥b');
    expect(map.byteLength).toBe(6);
    expect(map.codeUnitLength).toBe(4);
    expect(map.toByteOffset(1)).toBe(1); // high surrogate
    expect(map.toByteOffset(2)).toBe(1); // low surrogate maps to code point start
    expect(map.toByteOffset(3)).toBe(5); // 'b'
    expect(map.toCodeUnit(5)).toBe(3);
    // Mid-code-point byte offsets resolve to the containing code point start.
    expect(map.toCodeUnit(3)).toBe(1);
  });

  it('handles the end-of-text sentinel and rejects out-of-range values', () => {
    const map = new Utf8IndexMap('żX');
    expect(map.toCodeUnit(map.byteLength)).toBe(2);
    expect(map.toByteOffset(2)).toBe(3);
    expect(() => map.toCodeUnit(99)).toThrow(RangeError);
    expect(() => map.toByteOffset(-1)).toThrow(RangeError);
  });
});
