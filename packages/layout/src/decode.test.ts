import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RawStorageLayout } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { LayoutDecodeError, decodeStorageLayout } from './decode.ts';

const fixturesRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures');

function publicFixtureLayout(): RawStorageLayout {
  const extract = JSON.parse(
    readFileSync(join(fixturesRoot, 'expected', 'PackedInheritance.extract.json'), 'utf8'),
  ) as { contracts: Record<string, { storageLayout: RawStorageLayout }> };
  const layout = extract.contracts['Main.sol:PackedInheritance']?.storageLayout;
  if (!layout) throw new Error('fixture layout missing');
  return layout;
}

/** astId → declaring contract, keyed off the reviewed fixture labels. */
function fixtureResolver(layout: RawStorageLayout): (astId: number) => string | null {
  const byLabel: Record<string, string> = {
    baseAValue: 'BaseA',
    baseAStamp: 'BaseA',
    baseBCounter: 'BaseB',
    baseBFlag: 'BaseB',
    position: 'PackedInheritance',
    checkpoints: 'PackedInheritance',
    derivedTail: 'PackedInheritance',
  };
  const byAstId = new Map<number, string>();
  for (const entry of layout.storage) {
    const declaring = byLabel[entry.label];
    if (declaring !== undefined) byAstId.set(entry.astId, declaring);
  }
  return (astId) => byAstId.get(astId) ?? null;
}

describe('public fixture ground truth (blocking cell facts)', () => {
  const layout = publicFixtureLayout();
  const model = decodeStorageLayout(layout, fixtureResolver(layout));
  const cells = model.items.filter((item) => item.kind === 'value');

  function cell(path: string) {
    const found = cells.find((item) => item.path === path);
    if (!found || found.kind !== 'value') throw new Error(`cell not found: ${path}`);
    return found;
  }

  it('materializes exactly the expected cells and slots', () => {
    expect(model.materializedCellCount).toBe(11);
    expect(model.materializedSlotCount).toBe(5);
  });

  it('collapses the fixture reference types with their compiler encodings', () => {
    // The fixture's mapping, dynamic array and string reserve slots 5..7. They
    // are collapsed, never materialized, so the cell and slot counts above are
    // unchanged by their presence.
    const collapsed = model.items.filter((item) => item.kind === 'collapsed');
    expect(collapsed.map((span) => [span.path, span.startSlot, span.encoding])).toEqual([
      ['balances', 5n, 'mapping'],
      ['history', 6n, 'dynamic_array'],
      ['note', 7n, 'bytes'],
    ]);
  });

  it('packs BaseA and BaseB into slot 0 with byte-exact offsets', () => {
    expect(cell('baseAValue')).toMatchObject({
      slot: 0n,
      byteOffset: 0,
      byteLength: 16,
      declaringContract: 'BaseA',
    });
    expect(cell('baseAStamp')).toMatchObject({
      slot: 0n,
      byteOffset: 16,
      byteLength: 8,
      declaringContract: 'BaseA',
    });
    expect(cell('baseBCounter')).toMatchObject({
      slot: 0n,
      byteOffset: 24,
      byteLength: 4,
      declaringContract: 'BaseB',
    });
    expect(cell('baseBFlag')).toMatchObject({
      slot: 0n,
      byteOffset: 28,
      byteLength: 1,
      declaringContract: 'BaseB',
    });
  });

  it('expands struct members recursively at slot 1', () => {
    expect(cell('position.amount')).toMatchObject({ slot: 1n, byteOffset: 0, byteLength: 16 });
    expect(cell('position.openedAt')).toMatchObject({ slot: 1n, byteOffset: 16, byteLength: 8 });
    expect(cell('position.active')).toMatchObject({ slot: 1n, byteOffset: 24, byteLength: 1 });
  });

  it('expands the static array with packing and stride across slots 2..3', () => {
    expect(cell('checkpoints[0]')).toMatchObject({ slot: 2n, byteOffset: 0, byteLength: 16 });
    expect(cell('checkpoints[1]')).toMatchObject({ slot: 2n, byteOffset: 16, byteLength: 16 });
    expect(cell('checkpoints[2]')).toMatchObject({ slot: 3n, byteOffset: 0, byteLength: 16 });
  });

  it('places the derived member at fresh slot 4', () => {
    expect(cell('derivedTail')).toMatchObject({
      slot: 4n,
      byteOffset: 0,
      byteLength: 4,
      declaringContract: 'PackedInheritance',
    });
  });
});

describe('byte-boundary cases', () => {
  it('places a packed value exactly at byte 31 and the next variable in a fresh slot', () => {
    const raw: RawStorageLayout = {
      storage: [
        {
          astId: 1,
          contract: 'Main.sol:B',
          label: 'wide',
          offset: 0,
          slot: '0',
          type: 't_uint248',
        },
        { astId: 2, contract: 'Main.sol:B', label: 'bit', offset: 31, slot: '0', type: 't_bool' },
        {
          astId: 3,
          contract: 'Main.sol:B',
          label: 'next',
          offset: 0,
          slot: '1',
          type: 't_uint256',
        },
      ],
      types: {
        t_uint248: { encoding: 'inplace', label: 'uint248', numberOfBytes: '31' },
        t_bool: { encoding: 'inplace', label: 'bool', numberOfBytes: '1' },
        t_uint256: { encoding: 'inplace', label: 'uint256', numberOfBytes: '32' },
      },
    };
    const model = decodeStorageLayout(raw, () => null);
    expect(model.items[1]).toMatchObject({ slot: 0n, byteOffset: 31, byteLength: 1 });
    expect(model.items[2]).toMatchObject({ slot: 1n, byteOffset: 0, byteLength: 32 });
  });

  it('expands arrays of multi-slot structs with whole-slot stride', () => {
    const raw: RawStorageLayout = {
      storage: [
        {
          astId: 1,
          contract: 'Main.sol:B',
          label: 'pairs',
          offset: 0,
          slot: '0',
          type: 't_array(t_struct(P)9_storage)2_storage',
        },
      ],
      types: {
        't_array(t_struct(P)9_storage)2_storage': {
          encoding: 'inplace',
          label: 'struct P[2]',
          numberOfBytes: '128',
          base: 't_struct(P)9_storage',
        },
        't_struct(P)9_storage': {
          encoding: 'inplace',
          label: 'struct P',
          numberOfBytes: '64',
          members: [
            {
              astId: 5,
              contract: 'Main.sol:B',
              label: 'a',
              offset: 0,
              slot: '0',
              type: 't_uint256',
            },
            {
              astId: 6,
              contract: 'Main.sol:B',
              label: 'b',
              offset: 0,
              slot: '1',
              type: 't_uint256',
            },
          ],
        },
        t_uint256: { encoding: 'inplace', label: 'uint256', numberOfBytes: '32' },
      },
    };
    const model = decodeStorageLayout(raw, () => null);
    const paths = model.items.map((item) => [item.path, item.kind === 'value' ? item.slot : null]);
    expect(paths).toEqual([
      ['pairs[0].a', 0n],
      ['pairs[0].b', 1n],
      ['pairs[1].a', 2n],
      ['pairs[1].b', 3n],
    ]);
  });
});

describe('failure modes and honest collapses', () => {
  it('throws a typed error for a missing type id', () => {
    const raw: RawStorageLayout = {
      storage: [{ astId: 1, contract: 'C', label: 'x', offset: 0, slot: '0', type: 't_ghost' }],
      types: {},
    };
    expect(() => decodeStorageLayout(raw, () => null)).toThrowError(LayoutDecodeError);
    try {
      decodeStorageLayout(raw, () => null);
    } catch (error) {
      expect((error as LayoutDecodeError).reason).toBe('missing-type');
    }
  });

  it('throws a typed error for cyclic type data', () => {
    const raw: RawStorageLayout = {
      storage: [{ astId: 1, contract: 'C', label: 'x', offset: 0, slot: '0', type: 't_struct(A)' }],
      types: {
        't_struct(A)': {
          encoding: 'inplace',
          label: 'struct A',
          numberOfBytes: '32',
          members: [
            { astId: 2, contract: 'C', label: 'self', offset: 0, slot: '0', type: 't_struct(A)' },
          ],
        },
      },
    };
    try {
      decodeStorageLayout(raw, () => null);
      throw new Error('expected a cycle error');
    } catch (error) {
      expect((error as LayoutDecodeError).reason).toBe('cycle');
    }
  });

  it('throws a typed error for malformed slot values', () => {
    const raw: RawStorageLayout = {
      storage: [
        { astId: 1, contract: 'C', label: 'x', offset: 0, slot: '0x10', type: 't_uint256' },
      ],
      types: { t_uint256: { encoding: 'inplace', label: 'uint256', numberOfBytes: '32' } },
    };
    try {
      decodeStorageLayout(raw, () => null);
      throw new Error('expected a malformed error');
    } catch (error) {
      expect((error as LayoutDecodeError).reason).toBe('malformed');
    }
  });

  it('collapses mappings as unsupported encoding with their exact extent', () => {
    const raw: RawStorageLayout = {
      storage: [
        { astId: 1, contract: 'C', label: 'balances', offset: 0, slot: '7', type: 't_mapping' },
      ],
      types: {
        t_mapping: {
          encoding: 'mapping',
          label: 'mapping(address => uint256)',
          numberOfBytes: '32',
        },
      },
    };
    const model = decodeStorageLayout(raw, () => null);
    expect(model.items[0]).toMatchObject({
      kind: 'collapsed',
      reason: 'unsupported-encoding',
      encoding: 'mapping',
      startSlot: 7n,
      numberOfBytes: 32n,
    });
  });

  it('reports the compiler encoding for dynamic arrays, bytes and string', () => {
    const raw: RawStorageLayout = {
      storage: [
        { astId: 1, contract: 'C', label: 'arr', offset: 0, slot: '0', type: 't_arr' },
        { astId: 2, contract: 'C', label: 'blob', offset: 0, slot: '1', type: 't_bytes' },
        { astId: 3, contract: 'C', label: 'name', offset: 0, slot: '2', type: 't_string' },
      ],
      types: {
        t_arr: { encoding: 'dynamic_array', label: 'uint256[]', numberOfBytes: '32' },
        t_bytes: { encoding: 'bytes', label: 'bytes', numberOfBytes: '32' },
        t_string: { encoding: 'bytes', label: 'string', numberOfBytes: '32' },
      },
    };
    const model = decodeStorageLayout(raw, () => null);
    expect(model.items.map((item) => item.kind === 'collapsed' && item.encoding)).toEqual([
      'dynamic_array',
      'bytes',
      'bytes',
    ]);
  });

  it('marks an oversized inplace leaf as inplace, not as a reference type', () => {
    const raw: RawStorageLayout = {
      storage: [{ astId: 1, contract: 'C', label: 'wide', offset: 0, slot: '0', type: 't_wide' }],
      types: { t_wide: { encoding: 'inplace', label: 'ufixed', numberOfBytes: '64' } },
    };
    const model = decodeStorageLayout(raw, () => null);
    expect(model.items[0]).toMatchObject({
      kind: 'collapsed',
      reason: 'unsupported-encoding',
      encoding: 'inplace',
      numberOfBytes: 64n,
    });
  });

  it('rejects an encoding solc does not emit instead of guessing', () => {
    const raw: RawStorageLayout = {
      storage: [{ astId: 1, contract: 'C', label: 'odd', offset: 0, slot: '0', type: 't_odd' }],
      types: { t_odd: { encoding: 'quantum', label: 'odd', numberOfBytes: '32' } },
    };
    expect(() => decodeStorageLayout(raw, () => null)).toThrow(LayoutDecodeError);
  });

  it('collapses an unparsable static-array length honestly', () => {
    const raw: RawStorageLayout = {
      storage: [
        {
          astId: 1,
          contract: 'C',
          label: 'odd',
          offset: 0,
          slot: '0',
          type: 't_array(t_uint256)weird',
        },
      ],
      types: {
        't_array(t_uint256)weird': {
          encoding: 'inplace',
          label: 'uint256[?]',
          numberOfBytes: '96',
          base: 't_uint256',
        },
        t_uint256: { encoding: 'inplace', label: 'uint256', numberOfBytes: '32' },
      },
    };
    const model = decodeStorageLayout(raw, () => null);
    expect(model.items[0]).toMatchObject({
      kind: 'collapsed',
      reason: 'unsupported-length',
      numberOfBytes: 96n,
    });
  });

  it('collapses beyond the materialization guard instead of hanging', () => {
    const raw: RawStorageLayout = {
      storage: [
        {
          astId: 1,
          contract: 'C',
          label: 'huge',
          offset: 0,
          slot: '0',
          type: 't_array(t_uint256)100000_storage',
        },
      ],
      types: {
        't_array(t_uint256)100000_storage': {
          encoding: 'inplace',
          label: 'uint256[100000]',
          numberOfBytes: '3200000',
          base: 't_uint256',
        },
        t_uint256: { encoding: 'inplace', label: 'uint256', numberOfBytes: '32' },
      },
    };
    const model = decodeStorageLayout(raw, () => null);
    expect(model.items).toHaveLength(1);
    expect(model.items[0]).toMatchObject({
      kind: 'collapsed',
      reason: 'materialization-limit',
      startSlot: 0n,
      numberOfBytes: 3200000n, // the exact compiler-reported extent is preserved
    });
    expect(model.materializedCellCount).toBe(0);
  });
});
