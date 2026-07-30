import type {
  CollapsedStorageSpan,
  StaticStorageLayoutModel,
  StorageValueCell,
} from '@slotscope/domain';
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

function span(
  path: string,
  startSlot: bigint,
  encoding: CollapsedStorageSpan['encoding'],
  numberOfBytes: bigint,
  reason: CollapsedStorageSpan['reason'] = 'unsupported-encoding',
  typeLabel = 'x',
): CollapsedStorageSpan {
  return {
    kind: 'collapsed',
    path,
    typeId: `t_${path}`,
    typeLabel,
    startSlot,
    byteOffset: 0,
    numberOfBytes,
    encoding,
    reason,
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
    expect(rows.map((r) => r.endSlot)).toEqual([0n, 1n]);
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

  it('gives a mapping between two variables its own reserved row', () => {
    const balances = span(
      'balances',
      1n,
      'mapping',
      32n,
      'unsupported-encoding',
      'mapping(address => uint256)',
    );
    const { rows } = buildRows(model([cell('a', 0n, 0, 32), balances, cell('b', 2n, 0, 32)]));
    expect(rows.map((r) => r.slot)).toEqual([0n, 1n, 2n]);
    expect(rows[1]?.segments).toEqual([{ kind: 'reference', span: balances }]);
  });

  it('gives each reference encoding a reserved row', () => {
    const items = [
      span('history', 0n, 'dynamic_array', 32n),
      span('blob', 1n, 'bytes', 32n),
      span('note', 2n, 'bytes', 32n, 'unsupported-encoding', 'string'),
    ];
    const { rows } = buildRows(model(items));
    expect(rows.map((r) => r.slot)).toEqual([0n, 1n, 2n]);
    expect(rows.every((r) => r.segments[0]?.kind === 'reference')).toBe(true);
  });

  it('gives a static array of mappings one reserved row per element', () => {
    const { rows } = buildRows(
      model([
        span('m[0]', 0n, 'mapping', 32n),
        span('m[1]', 1n, 'mapping', 32n),
        span('m[2]', 2n, 'mapping', 32n),
      ]),
    );
    expect(rows.map((r) => r.slot)).toEqual([0n, 1n, 2n]);
  });

  it('collapses a multi-slot inplace span into one elided range row', () => {
    const big = span('big', 1n, 'inplace', 32000n, 'materialization-limit', 'uint256[1000]');
    const { rows, collapsed } = buildRows(model([cell('a', 0n, 0, 32), big]));
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual({
      slot: 1n,
      endSlot: 1000n,
      segments: [{ kind: 'elided', spans: [big] }],
    });
    expect(collapsed).toHaveLength(1);
  });

  it('reports an unclaimed slot run as an elided range with no spans', () => {
    const { rows } = buildRows(model([cell('a', 0n, 0, 32), cell('z', 4n, 0, 32)]));
    expect(rows.map((r) => [r.slot, r.endSlot])).toEqual([
      [0n, 0n],
      [1n, 3n],
      [4n, 4n],
    ]);
    expect(rows[1]?.segments).toEqual([{ kind: 'elided', spans: [] }]);
  });

  it('never leaves a hole between the first and last slot', () => {
    const { rows } = buildRows(
      model([
        cell('a', 0n, 0, 32),
        span('m', 1n, 'mapping', 32n),
        span('big', 2n, 'inplace', 320n, 'materialization-limit'),
        cell('tail', 12n, 0, 32),
      ]),
    );
    for (let i = 1; i < rows.length; i += 1) {
      expect(rows[i]?.slot).toBe((rows[i - 1]?.endSlot ?? -1n) + 1n);
    }
  });
});
