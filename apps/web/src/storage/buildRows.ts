import { groupCellsBySlot } from '@slotscope/layout';
import type {
  CollapsedStorageSpan,
  StaticStorageLayoutModel,
  StorageValueCell,
} from '@slotscope/domain';

const SLOT_BYTES = 32n;

export type RowSegment =
  | { kind: 'value'; cell: StorageValueCell }
  | { kind: 'gap'; fromByte: number; toByte: number }
  | { kind: 'reference'; span: CollapsedStorageSpan }
  | { kind: 'elided'; spans: readonly CollapsedStorageSpan[] };

export interface GridRow {
  slot: bigint;
  /** Last slot covered; equals `slot` for every row but an elided range. */
  endSlot: bigint;
  /** Segments ordered by ascending byte offset; gaps fill unused bytes. */
  segments: RowSegment[];
}

/** How many whole slots a byte extent occupies (at least one). */
function slotSpan(numberOfBytes: bigint): bigint {
  if (numberOfBytes <= SLOT_BYTES) return 1n;
  const whole = numberOfBytes / SLOT_BYTES;
  return numberOfBytes % SLOT_BYTES === 0n ? whole : whole + 1n;
}

type Claim =
  | { start: bigint; end: bigint; kind: 'cells'; cells: StorageValueCell[] }
  | { start: bigint; end: bigint; kind: 'reference'; span: CollapsedStorageSpan }
  | { start: bigint; end: bigint; kind: 'elided'; spans: CollapsedStorageSpan[] };

function byStart(a: Claim, b: Claim): number {
  return a.start < b.start ? -1 : a.start > b.start ? 1 : 0;
}

/** Bytes 0..31 of one slot, with explicit gaps for what no cell covers. */
function cellSegments(cells: StorageValueCell[]): RowSegment[] {
  const segments: RowSegment[] = [];
  let cursor = 0;
  for (const cell of [...cells].sort((a, b) => a.byteOffset - b.byteOffset)) {
    if (cell.byteOffset > cursor) {
      segments.push({ kind: 'gap', fromByte: cursor, toByte: cell.byteOffset - 1 });
    }
    segments.push({ kind: 'value', cell });
    cursor = cell.byteOffset + cell.byteLength;
  }
  if (cursor < 32) segments.push({ kind: 'gap', fromByte: cursor, toByte: 31 });
  return segments;
}

/**
 * One row per slot the compiler accounted for, in ascending slot order, with
 * no hole between the first and last row.
 *
 * A reference type (mapping, dynamic array, bytes/string) reserves exactly one
 * slot it may never fill, so it earns its own row rather than vanishing from
 * the sequence. An inplace span the decoder did not expand can cover thousands
 * of slots, so it becomes a single elided range row instead of thousands of
 * rows — and any run of slots nothing claims becomes an elided range with no
 * spans, which is honest about the hole rather than hiding it.
 *
 * Collapsed spans are still returned in full: announced, never dropped.
 */
export function buildRows(model: StaticStorageLayoutModel): {
  rows: GridRow[];
  collapsed: CollapsedStorageSpan[];
} {
  const bySlot = groupCellsBySlot(model.items);
  const collapsed = model.items.filter(
    (item): item is CollapsedStorageSpan => item.kind === 'collapsed',
  );

  const claims: Claim[] = [];
  for (const [slotKey, cells] of bySlot) {
    const slot = BigInt(slotKey);
    claims.push({ start: slot, end: slot, kind: 'cells', cells: [...cells] });
  }
  for (const span of collapsed) {
    // A reference head is exactly one word and never shares its slot with a
    // materialized cell; anything else keeps its exact compiler-reported extent.
    if (span.encoding !== 'inplace' && !bySlot.has(span.startSlot.toString())) {
      claims.push({ start: span.startSlot, end: span.startSlot, kind: 'reference', span });
      continue;
    }
    const end = span.startSlot + slotSpan(span.numberOfBytes) - 1n;
    claims.push({ start: span.startSlot, end, kind: 'elided', spans: [span] });
  }
  if (claims.length === 0) return { rows: [], collapsed };

  claims.sort(byStart);

  const rows: GridRow[] = [];
  let cursor = claims[0]!.start;
  let index = 0;
  while (index < claims.length) {
    const claim = claims[index]!;
    if (claim.end < cursor) {
      // Already covered by a wider elided range emitted before it.
      index += 1;
      continue;
    }
    if (claim.start > cursor) {
      rows.push({
        slot: cursor,
        endSlot: claim.start - 1n,
        segments: [{ kind: 'elided', spans: [] }],
      });
      cursor = claim.start;
      continue;
    }
    if (claim.kind === 'cells') {
      rows.push({ slot: claim.start, endSlot: claim.start, segments: cellSegments(claim.cells) });
    } else if (claim.kind === 'reference') {
      rows.push({
        slot: claim.start,
        endSlot: claim.start,
        segments: [{ kind: 'reference', span: claim.span }],
      });
    } else {
      // Merge every elided claim that overlaps this one into a single range.
      const spans = [...claim.spans];
      let end = claim.end;
      let next = index + 1;
      while (next < claims.length) {
        const other = claims[next]!;
        if (other.kind !== 'elided' || other.start > end) break;
        spans.push(...other.spans);
        if (other.end > end) end = other.end;
        next += 1;
      }
      rows.push({ slot: claim.start, endSlot: end, segments: [{ kind: 'elided', spans }] });
      index = next - 1;
    }
    cursor = rows[rows.length - 1]!.endSlot + 1n;
    index += 1;
  }
  return { rows, collapsed };
}
