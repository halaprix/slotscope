import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SourceMapDecodeError, decodeSourceMap, type SourceMapEntry } from './source-map.ts';

describe('decodeSourceMap goldens', () => {
  it('decodes explicit segments', () => {
    const entries = decodeSourceMap('0:10:0:-:0;12:4:0:i:1');
    expect(entries).toEqual([
      { byteStart: 0, byteLength: 10, fileIndex: 0, jump: '-', modifierDepth: 0 },
      { byteStart: 12, byteLength: 4, fileIndex: 0, jump: 'i', modifierDepth: 1 },
    ]);
  });

  it('carries forward every omitted field, including fully empty segments', () => {
    const entries = decodeSourceMap('5:7:0:o:2;;:3;8');
    expect(entries).toEqual([
      { byteStart: 5, byteLength: 7, fileIndex: 0, jump: 'o', modifierDepth: 2 },
      { byteStart: 5, byteLength: 7, fileIndex: 0, jump: 'o', modifierDepth: 2 },
      { byteStart: 5, byteLength: 3, fileIndex: 0, jump: 'o', modifierDepth: 2 },
      { byteStart: 8, byteLength: 3, fileIndex: 0, jump: 'o', modifierDepth: 2 },
    ]);
  });

  it('preserves -1 file indexes as compiler-generated entries', () => {
    const entries = decodeSourceMap('0:5:0;10:2:-1;;');
    expect(entries[1]?.fileIndex).toBe(-1);
    expect(entries[2]?.fileIndex).toBe(-1); // inherited
    expect(entries[3]?.fileIndex).toBe(-1);
  });

  it('rejects malformed segments', () => {
    expect(() => decodeSourceMap('0:5:0:x')).toThrow(SourceMapDecodeError);
    expect(() => decodeSourceMap('a:5:0')).toThrow(SourceMapDecodeError);
    expect(() => decodeSourceMap('1:2:3:-:0:9')).toThrow(SourceMapDecodeError);
  });
});

describe('decodeSourceMap properties', () => {
  const entryArb = fc.record({
    byteStart: fc.integer({ min: 0, max: 10_000 }),
    byteLength: fc.integer({ min: 0, max: 500 }),
    fileIndex: fc.integer({ min: -1, max: 3 }),
    jump: fc.constantFrom('-' as const, 'i' as const, 'o' as const),
    modifierDepth: fc.integer({ min: 0, max: 4 }),
  });

  function compress(entries: SourceMapEntry[], omitUnchanged: boolean[]): string {
    return entries
      .map((entry, i) => {
        const previous = entries[i - 1];
        const omit = i > 0 && (omitUnchanged[i] ?? false);
        const fields = [
          omit && previous?.byteStart === entry.byteStart ? '' : String(entry.byteStart),
          omit && previous?.byteLength === entry.byteLength ? '' : String(entry.byteLength),
          omit && previous?.fileIndex === entry.fileIndex ? '' : String(entry.fileIndex),
          omit && previous?.jump === entry.jump ? '' : entry.jump,
          omit && previous?.modifierDepth === entry.modifierDepth
            ? ''
            : String(entry.modifierDepth),
        ];
        // Trim trailing empty fields the way solc does.
        while (fields.length > 0 && fields[fields.length - 1] === '') fields.pop();
        return fields.join(':');
      })
      .join(';');
  }

  it('inherited-field compression round-trips to the full entry list', () => {
    fc.assert(
      fc.property(
        fc.array(entryArb, { minLength: 1, maxLength: 50 }),
        fc.array(fc.boolean(), { minLength: 50, maxLength: 50 }),
        (entries, omissions) => {
          const compressed = compress(entries, omissions);
          const decoded = decodeSourceMap(compressed);
          expect(decoded).toEqual(entries);
        },
      ),
    );
  });
});
