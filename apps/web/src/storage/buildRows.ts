import { groupCellsBySlot } from '@slotscope/layout';
import type {
  CollapsedStorageSpan,
  StaticStorageLayoutModel,
  StorageValueCell,
} from '@slotscope/domain';

export type RowSegment =
  { kind: 'value'; cell: StorageValueCell } | { kind: 'gap'; fromByte: number; toByte: number };

export interface GridRow {
  slot: bigint;
  /** Segments ordered by ascending byte offset; gaps fill unused bytes. */
  segments: RowSegment[];
}

/**
 * Groups materialized value cells into one row per slot (ascending) and
 * fills unused bytes with explicit gap segments so every row covers exactly
 * bytes 0..31. Collapsed spans are returned separately — they are announced,
 * never silently dropped.
 */
export function buildRows(model: StaticStorageLayoutModel): {
  rows: GridRow[];
  collapsed: CollapsedStorageSpan[];
} {
  const bySlot = groupCellsBySlot(model.items);
  const collapsed = model.items.filter(
    (item): item is CollapsedStorageSpan => item.kind === 'collapsed',
  );

  const rows: GridRow[] = [];
  const slots = [...bySlot.keys()]
    .map((s) => BigInt(s))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const slot of slots) {
    const cells = (bySlot.get(slot.toString()) ?? []).sort((a, b) => a.byteOffset - b.byteOffset);
    const segments: RowSegment[] = [];
    let cursor = 0;
    for (const cell of cells) {
      if (cell.byteOffset > cursor) {
        segments.push({ kind: 'gap', fromByte: cursor, toByte: cell.byteOffset - 1 });
      }
      segments.push({ kind: 'value', cell });
      cursor = cell.byteOffset + cell.byteLength;
    }
    if (cursor < 32) segments.push({ kind: 'gap', fromByte: cursor, toByte: 31 });
    rows.push({ slot, segments });
  }
  return { rows, collapsed };
}
