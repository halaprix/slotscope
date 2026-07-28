import type { StaticStorageLayoutModel, StorageValueCell } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { buildRows } from './buildRows';

function cell(
  path: string,
  slot: bigint,
  byteOffset: number,
  byteLength: number,
): StorageValueCell {
  return {
    kind: 'value',
    path,
    typeId: 't_x',
    typeLabel: 'x',
    slot,
    byteOffset,
    byteLength,
    declaringContract: null,
    astId: null,
  };
}

function model(items: StaticStorageLayoutModel['items']): StaticStorageLayoutModel {
  return { items, materializedCellCount: items.length, materializedSlotCount: 0 };
}

describe('buildRows', () => {
  it('groups by slot ascending and fills gaps to cover bytes 0..31', () => {
    const { rows } = buildRows(
      model([cell('b', 1n, 0, 32), cell('a1', 0n, 0, 16), cell('a2', 0n, 24, 4)]),
    );
    expect(rows.map((r) => r.slot)).toEqual([0n, 1n]);
    expect(rows[0]?.segments).toEqual([
      { kind: 'value', cell: expect.objectContaining({ path: 'a1' }) },
      { kind: 'gap', fromByte: 16, toByte: 23 },
      { kind: 'value', cell: expect.objectContaining({ path: 'a2' }) },
      { kind: 'gap', fromByte: 28, toByte: 31 },
    ]);
    expect(rows[1]?.segments).toEqual([
      { kind: 'value', cell: expect.objectContaining({ path: 'b' }) },
    ]);
  });

  it('returns collapsed spans separately, never dropping them', () => {
    const { rows, collapsed } = buildRows(
      model([
        cell('a', 0n, 0, 32),
        {
          kind: 'collapsed',
          path: 'big',
          typeId: 't_big',
          typeLabel: 'big[1000]',
          startSlot: 1n,
          byteOffset: 0,
          numberOfBytes: 32000n,
          reason: 'materialization-limit',
          declaringContract: null,
          astId: null,
        },
      ]),
    );
    expect(rows).toHaveLength(1);
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0]?.reason).toBe('materialization-limit');
  });
});
