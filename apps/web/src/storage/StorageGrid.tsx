import { useMemo, useRef, useState } from 'react';
import type { CollapsedStorageSpan, ContractArtifact } from '@slotscope/domain';
import { LayoutDecodeError, decodeStorageLayout } from '@slotscope/layout';
import { buildRows, type RowSegment } from './buildRows';
import { ownerChipText } from './ownerChip';
import { buildDerivedChildren, type DerivedChild } from './derivedRows';
import { readReference, type ReferenceReading } from './referenceValue';
import type { StorageRuntimeView } from './runtimeView';

export interface StorageGridProps {
  artifact: ContractArtifact | null;
  declaringContracts: Readonly<Record<number, string>>;
  /** contract name → owner suffix ('a'|'b'|'c'), shared with the editor spine. */
  ownerSuffixByContract?: ReadonlyMap<string, string>;
  /** What the machine has observed about these slots; null before any run. */
  runtime?: StorageRuntimeView | null;
  /**
   * Which address space this grid shows. Transient storage numbers from 0 in
   * its own space and is discarded when the transaction ends, so it needs its
   * own copy — and it has no derived children, because Solidity has no
   * transient reference types.
   */
  space?: 'persistent' | 'transient';
}

const OWNER_CLASSES = ['owner-a', 'owner-b', 'owner-c'];

function segmentAria(segment: RowSegment, slot: bigint, reading: ReferenceReading | null): string {
  if (segment.kind === 'gap') {
    return `Slot ${slot}, bytes ${segment.fromByte}–${segment.toByte}: unused`;
  }
  if (segment.kind === 'reference') {
    const measured =
      reading !== null && reading.measured !== null ? `; last observed: ${reading.measured}` : '';
    return `Slot ${slot}, bytes 31–0: ${segment.span.path}, type ${segment.span.typeLabel}, ${
      reading?.sentence ?? 'reserved base slot'
    }${measured}`;
  }
  if (segment.kind === 'elided') {
    const reasons = segment.spans.map((span) => `${span.path}: ${collapsedReason(span)}`).join(' ');
    return segment.spans.length === 0
      ? `Slots ${slot} onward: no declared variable`
      : `Slots ${slot} onward: not expanded — ${reasons}`;
  }
  const cell = segment.cell;
  const end = cell.byteOffset + cell.byteLength - 1;
  return `Slot ${cell.slot}, bytes ${cell.byteOffset}–${end}: ${cell.path}, type ${cell.typeLabel}${
    cell.declaringContract !== null ? `, declared in ${cell.declaringContract}` : ''
  }`;
}

/** Visual grid column for a byte span: byte 31 leftmost, byte 0 rightmost. */
function gridColumn(byteOffset: number, byteLength: number): string {
  const startColumn = 2 + (31 - (byteOffset + byteLength - 1));
  return `${startColumn} / span ${byteLength}`;
}

/**
 * Accessible slot grid: one row per slot, 32 byte positions, roving focus
 * (arrows/Home/End; Enter opens the details region), sticky slot labels,
 * contained horizontal scrolling, and text labels alongside owner colors.
 */
/** 3-letter chip from a contract name: its capitals/digits, e.g. PI, BA. */
/**
 * Honest copy per collapsed reason. A reference type is not "unexpanded" —
 * its entries live at keccak-derived slots that exist only at runtime; the
 * static grid shows the declared base slot, and the trace names the rest.
 */
function collapsedReason(span: CollapsedStorageSpan): string {
  if (span.reason === 'materialization-limit') {
    return 'collapsed by the materialization guard (too many cells to render).';
  }
  if (span.reason === 'unsupported-length') {
    return 'the declared array length could not be read from the layout.';
  }
  const label = span.typeLabel;
  if (label.startsWith('mapping')) {
    return 'entries live at keccak-derived slots that exist only at runtime — deploy and call a function that touches it, and the storage accesses under the trace will name each one.';
  }
  if (label.endsWith('[]') || label === 'bytes' || label === 'string') {
    return 'the base slot holds only the length; the data lives at keccak-derived slots — run a call that touches it and the trace names them.';
  }
  return 'this encoding has no static per-slot expansion; runtime accesses are still named in the trace.';
}

export function StorageGrid({
  artifact,
  declaringContracts,
  ownerSuffixByContract,
  runtime = null,
  space = 'persistent',
}: StorageGridProps) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [focusPos, setFocusPos] = useState<[number, number]>([0, 0]);
  const [details, setDetails] = useState<string | null>(null);
  const [pinnedSlot, setPinnedSlot] = useState<string | null>(null);

  const decoded = useMemo(() => {
    if (artifact === null || artifact.storageLayout === null) return null;
    try {
      const model = decodeStorageLayout(
        artifact.storageLayout,
        (astId) => declaringContracts[astId] ?? null,
      );
      return { ...buildRows(model), error: null as string | null };
    } catch (error) {
      if (error instanceof LayoutDecodeError) {
        return { rows: [], collapsed: [], error: `${error.reason}: ${error.message}` };
      }
      throw error;
    }
  }, [artifact, declaringContracts]);

  const ownerClass = useMemo(() => {
    const owners = new Map<string, string>();
    if (decoded === null) return owners;
    for (const row of decoded.rows) {
      for (const segment of row.segments) {
        if (segment.kind !== 'value' || segment.cell.declaringContract === null) continue;
        if (!owners.has(segment.cell.declaringContract)) {
          // Shared assignment (editor spine + grid) wins so one contract has
          // one hue everywhere; rotation is the fallback.
          const shared = ownerSuffixByContract?.get(segment.cell.declaringContract);
          owners.set(
            segment.cell.declaringContract,
            shared !== undefined
              ? `owner-${shared}`
              : (OWNER_CLASSES[owners.size % OWNER_CLASSES.length] ?? 'owner-a'),
          );
        }
      }
    }
    return owners;
  }, [decoded, ownerSuffixByContract]);

  // Children attach here, not in buildRows: the gapless invariant is about
  // DECLARED slots, and a keccak-derived slot is not one of them.
  const derived = useMemo(() => {
    // Transient storage has no reference types, so it has no derived slots at
    // all. Reconstructing against persistent keccaks could only invent a link.
    if (decoded === null || space === 'transient')
      return { byParentSlot: new Map<string, DerivedChild[]>(), orphans: [] };
    const declared = new Set(decoded.rows.map((row) => row.slot.toString()));
    return buildDerivedChildren(
      runtime?.observations ?? null,
      runtime?.resolutions ?? [],
      declared,
    );
  }, [decoded, runtime, space]);

  // Roving focus indexes a flat list, so a child row is reachable by arrow keys
  // exactly like a slot row. One entry per navigable row, holding its cell count.
  const focusGeometry = useMemo(() => {
    const cellCounts: number[] = [];
    const flatIndexByRow: number[] = [];
    if (decoded !== null) {
      for (const row of decoded.rows) {
        flatIndexByRow.push(cellCounts.length);
        cellCounts.push(row.segments.length);
        const kids = derived.byParentSlot.get(row.slot.toString()) ?? [];
        for (let i = 0; i < kids.length; i += 1) cellCounts.push(1);
      }
    }
    return { cellCounts, flatIndexByRow };
  }, [decoded, derived]);

  if (artifact === null || artifact.storageLayout === null) {
    return (
      <section aria-label="Storage">
        <h2>Storage</h2>
        <p>No storage layout is available for this selection.</p>
      </section>
    );
  }
  if (decoded === null) return null;
  if (decoded.error !== null) {
    return (
      <section aria-label="Storage">
        <h2>Storage</h2>
        <p role="alert">Storage layout could not be decoded — {decoded.error}</p>
      </section>
    );
  }

  function moveFocus(rowDelta: number, cellDelta: number, absolute?: 'home' | 'end') {
    if (decoded === null) return;
    let [row, cellIndex] = focusPos;
    const counts = focusGeometry.cellCounts;
    row = Math.min(Math.max(row + rowDelta, 0), counts.length - 1);
    const cells = counts[row] ?? 1;
    if (absolute === 'home') cellIndex = 0;
    else if (absolute === 'end') cellIndex = cells - 1;
    else cellIndex = Math.min(Math.max(cellIndex + cellDelta, 0), cells - 1);
    setFocusPos([row, cellIndex]);
    gridRef.current?.querySelector<HTMLElement>(`[data-grid-pos="${row}:${cellIndex}"]`)?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    switch (event.key) {
      case 'ArrowRight':
        event.preventDefault();
        moveFocus(0, 1);
        return;
      case 'ArrowLeft':
        event.preventDefault();
        moveFocus(0, -1);
        return;
      case 'ArrowDown':
        event.preventDefault();
        moveFocus(1, 0);
        return;
      case 'ArrowUp':
        event.preventDefault();
        moveFocus(-1, 0);
        return;
      case 'Home':
        event.preventDefault();
        moveFocus(0, 0, 'home');
        return;
      case 'End':
        event.preventDefault();
        moveFocus(0, 0, 'end');
        return;
    }
  }

  function openDetails(segment: RowSegment, slot: bigint, reading: ReferenceReading | null) {
    setDetails(segmentAria(segment, slot, reading));
  }

  return (
    <section aria-label="Storage">
      <h2>Storage</h2>
      {ownerClass.size > 0 && (
        <p data-testid="owner-legend">
          Declared in:{' '}
          {[...ownerClass.entries()].map(([owner, cls]) => (
            <span key={owner} className={`owner-chip ${cls}`}>
              {owner}
            </span>
          ))}
        </p>
      )}
      <div
        role="grid"
        aria-label="Storage layout"
        aria-rowcount={focusGeometry.cellCounts.length}
        className="storage-grid"
        ref={gridRef}
        onKeyDown={onKeyDown}
      >
        {/* Byte ruler: structure carrying the direction rule. Decorative for
            AT (the caption below keeps the sentence). */}
        <div className="storage-row storage-ruler" aria-hidden="true">
          <div className="storage-ruler-label">MSB ◄</div>
          {Array.from({ length: 32 }, (_, i) => {
            const byte = 31 - i;
            const major = byte % 8 === 7 || byte === 31 || byte === 0;
            return (
              <span
                key={byte}
                className={`ruler-tick${major ? ' is-major' : ''}${byte === 0 ? ' is-lsb' : ''}`}
                style={{ gridColumn: 2 + i, gridRow: 1 }}
              >
                {major ? byte : ''}
              </span>
            );
          })}
        </div>
        {decoded.rows.map((row, declaredIndex) => {
          const rowIndex = focusGeometry.flatIndexByRow[declaredIndex] ?? declaredIndex;
          const children = derived.byParentSlot.get(row.slot.toString()) ?? [];
          const isSlotPinned = pinnedSlot === row.slot.toString();
          // MSB-first: the record reads in the same direction as the band.
          // A reserved row has exactly one segment; its record replaces the
          // prose that used to live under "Not expanded".
          const head = row.segments[0];
          const referenceSpan = head?.kind === 'reference' ? head.span : null;
          // The same count that drives the child rows below, so the chip and
          // the rows can never disagree. Counting resolutions by baseVariable
          // instead double-counted a dynamic array's own length slot (read on
          // entry, written on exit) as if it were a second entry.
          const derivedSeen = children.length;
          const recordCells = row.segments
            .filter((segment) => segment.kind === 'value')
            .map((segment) => (segment as Extract<RowSegment, { kind: 'value' }>).cell)
            .sort((a, b) => b.byteOffset - a.byteOffset);
          return (
            <div key={row.slot.toString()} role="rowgroup" className="storage-slot-group">
              <div role="row" className={`storage-row${isSlotPinned ? ' is-slot-pinned' : ''}`}>
                <div role="rowheader" className="storage-slot-label">
                  <span className="storage-slot-number">
                    {row.endSlot === row.slot
                      ? `slot ${row.slot.toString()}`
                      : `slots ${row.slot.toString()}–${row.endSlot.toString()}`}
                  </span>
                  <button
                    type="button"
                    className="storage-slot-pin"
                    aria-pressed={isSlotPinned}
                    aria-label={`Pin slot ${row.slot.toString()}`}
                    onClick={() => setPinnedSlot(isSlotPinned ? null : row.slot.toString())}
                  >
                    {isSlotPinned ? 'PINNED' : 'PIN'}
                  </button>
                </div>
                {row.segments.map((segment, cellIndex) => {
                  const isFocused = focusPos[0] === rowIndex && focusPos[1] === cellIndex;
                  const reading: ReferenceReading | null =
                    segment.kind === 'reference'
                      ? readReference(
                          segment.span,
                          runtime?.wordsBySlot.get(row.slot.toString()) ?? null,
                        )
                      : null;
                  // Explicit gridRow: segments arrive in ascending byte order but
                  // render right-to-left, so auto-placement would wrap them.
                  const style =
                    segment.kind === 'value'
                      ? {
                          gridColumn: gridColumn(segment.cell.byteOffset, segment.cell.byteLength),
                          gridRow: 1,
                        }
                      : segment.kind === 'gap'
                        ? {
                            gridColumn: gridColumn(
                              segment.fromByte,
                              segment.toByte - segment.fromByte + 1,
                            ),
                            gridRow: 1,
                          }
                        : { gridColumn: gridColumn(0, 32), gridRow: 1 };
                  const cls =
                    segment.kind === 'value'
                      ? `storage-cell ss-emphasis ${
                          segment.cell.declaringContract !== null
                            ? (ownerClass.get(segment.cell.declaringContract) ?? '')
                            : ''
                        }`
                      : segment.kind === 'gap'
                        ? 'storage-cell storage-gap'
                        : segment.kind === 'reference'
                          ? `storage-cell ss-emphasis is-reference${
                              reading?.anomaly === true ? ' is-anomaly' : ''
                            }`
                          : 'storage-cell is-elided';
                  return (
                    <div
                      role="gridcell"
                      key={cellIndex}
                      data-grid-pos={`${rowIndex}:${cellIndex}`}
                      tabIndex={isFocused ? 0 : -1}
                      className={cls}
                      style={style}
                      data-testid={
                        segment.kind === 'reference'
                          ? 'storage-reference'
                          : segment.kind === 'elided'
                            ? 'storage-elided'
                            : undefined
                      }
                      title={segmentAria(segment, row.slot, reading)}
                      aria-label={segmentAria(segment, row.slot, reading)}
                      onFocus={() => {
                        setFocusPos([rowIndex, cellIndex]);
                        openDetails(segment, row.slot, reading);
                      }}
                      onClick={() => {
                        setFocusPos([rowIndex, cellIndex]);
                        openDetails(segment, row.slot, reading);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          openDetails(segment, row.slot, reading);
                        }
                      }}
                    >
                      {segment.kind === 'value' ? (
                        <span className="storage-cell-text">
                          {/* The band is the map: only wide cells carry text;
                            the record list below is the readable carrier. */}
                          {segment.cell.byteLength >= 8 && (
                            <span className="storage-cell-name">{segment.cell.path}</span>
                          )}
                        </span>
                      ) : segment.kind === 'gap' ? (
                        <span aria-hidden="true" className="storage-cell-text">
                          {segment.toByte - segment.fromByte + 1 > 5 && (
                            <span className="storage-cell-meta">
                              {segment.toByte - segment.fromByte + 1 > 5
                                ? `${segment.toByte - segment.fromByte + 1} B free`
                                : ''}
                            </span>
                          )}
                        </span>
                      ) : segment.kind === 'reference' && reading !== null ? (
                        <span className="storage-cell-text">
                          <span className="storage-cell-name">{segment.span.path}</span>
                          <span className="storage-reference-eyebrow">{reading.eyebrow}</span>
                          {reading.measured !== null && (
                            <span className="ss-measured">{reading.measured}</span>
                          )}
                        </span>
                      ) : segment.kind === 'elided' ? (
                        <span aria-hidden="true" className="storage-cell-text">
                          <span className="storage-cell-meta">
                            {segment.spans.length === 0
                              ? 'no declared variable'
                              : `not expanded · ${segment.spans.length} span${
                                  segment.spans.length === 1 ? '' : 's'
                                }`}
                          </span>
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              {/* The record: the readable carrier for every field in the band.
                Purely visual — the cells above already speak the same facts
                to assistive tech, so this stays out of the a11y tree. */}
              {recordCells.length > 0 && (
                <div className="storage-record" aria-hidden="true" data-testid="storage-record">
                  {recordCells.map((cell, index) => (
                    <span key={index} className="storage-record-item">
                      {cell.declaringContract !== null && (
                        <span
                          className={`storage-record-chip ${
                            ownerClass.get(cell.declaringContract) ?? ''
                          }`}
                        >
                          {ownerChipText(cell.declaringContract)}
                        </span>
                      )}
                      <span className="storage-record-name">{cell.path}</span>
                      <span className="storage-record-bytes">
                        {cell.byteLength === 1
                          ? `[${cell.byteOffset}]`
                          : `[${cell.byteOffset + cell.byteLength - 1}:${cell.byteOffset}]`}
                      </span>
                      <span className="storage-record-type">{cell.typeLabel}</span>
                    </span>
                  ))}
                </div>
              )}
              {referenceSpan !== null && (
                <div className="storage-record" aria-hidden="true" data-testid="storage-record">
                  <span className="storage-record-item">
                    <span className="storage-record-name">{referenceSpan.path}</span>
                    <span className="storage-record-type">{referenceSpan.typeLabel}</span>
                    <span className="storage-record-note">
                      {
                        readReference(
                          referenceSpan,
                          runtime?.wordsBySlot.get(row.slot.toString()) ?? null,
                        ).sentence
                      }
                    </span>
                    {derivedSeen > 0 && (
                      <span className="ss-measured">
                        {`${derivedSeen} entr${derivedSeen === 1 ? 'y' : 'ies'} seen`}
                      </span>
                    )}
                  </span>
                </div>
              )}
              {children.length > 0 && (
                <div className="storage-derived" data-testid="storage-derived">
                  <p className="storage-derived-note">
                    derived · not the next slot — these live at keccak-derived addresses, shown as
                    the EVM computes them
                  </p>
                  {children.map((child, childIndex) => {
                    const flatIndex = rowIndex + 1 + childIndex;
                    const isFocused = focusPos[0] === flatIndex && focusPos[1] === 0;
                    const aria = `${child.rail}: ${child.title}${
                      child.valueDisplay !== null ? `, last observed ${child.valueDisplay}` : ''
                    }${child.readOnly ? ', read only in this run' : ''}, ${child.status}`;
                    return (
                      <div role="row" className="storage-row storage-derived-row" key={child.slot}>
                        <div role="rowheader" className="storage-slot-label is-derived-rail">
                          <span className="storage-slot-number">{child.rail}</span>
                        </div>
                        <div
                          role="gridcell"
                          data-grid-pos={`${flatIndex}:0`}
                          tabIndex={isFocused ? 0 : -1}
                          className={`storage-cell ss-emphasis is-derived${
                            child.readOnly ? ' is-read-only' : ''
                          }`}
                          style={{ gridColumn: gridColumn(0, 32), gridRow: 1 }}
                          title={`slot 0x${BigInt(child.slot).toString(16)} — ${aria}`}
                          aria-label={aria}
                          onFocus={() => {
                            setFocusPos([flatIndex, 0]);
                            setDetails(aria);
                          }}
                          onClick={() => {
                            setFocusPos([flatIndex, 0]);
                            setDetails(aria);
                          }}
                        >
                          <span className="storage-cell-text">
                            <span className="storage-cell-name">{child.title}</span>
                            {child.readOnly && (
                              <span className="storage-reference-eyebrow">read only</span>
                            )}
                            {child.valueDisplay !== null && (
                              <span className="ss-measured">{child.valueDisplay}</span>
                            )}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        {derived.orphans.length > 0 && (
          <div role="rowgroup" className="storage-slot-group" data-testid="storage-orphans">
            <p className="storage-derived-note">
              touched, but not traceable to a declared slot — the run reached these by means the
              layout cannot explain
            </p>
            {derived.orphans.map((child) => (
              <div role="row" className="storage-row storage-derived-row" key={child.slot}>
                <div role="rowheader" className="storage-slot-label is-derived-rail">
                  <span className="storage-slot-number">{child.title}</span>
                </div>
                <div
                  role="gridcell"
                  className="storage-cell is-elided"
                  style={{ gridColumn: gridColumn(0, 32), gridRow: 1 }}
                  aria-label={`${child.title}: no derivation could be reconstructed`}
                >
                  <span className="storage-cell-meta">no derivation reconstructed</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {space === 'transient' && (
        <p className="storage-caption" data-testid="transient-note">
          {runtime !== null && runtime.wordsBySlot.size > 0
            ? 'observed during the transaction · discarded when it ended — transient storage does not survive the call'
            : 'transient storage is empty outside a transaction — run a call to see these slots hold anything'}
        </p>
      )}

      <p data-testid="byte-direction-legend" className="storage-caption">
        Byte direction: offset 0 is the least-significant (rightmost) byte of each slot; byte 31 is
        leftmost. Fields pack upward from the least significant byte, so a row reads exactly as the
        word does in the EVM — hatched cells are unused padding the compiler left behind. A
        full-width outlined row is a slot a reference type reserves; amber inside it is a value the
        machine was observed to put there.
      </p>

      {/* No "Not expanded" list: every collapsed span now has a row of its own —
        a reference head or an elided range — and the record under each band
        carries the sentence a reader used to find down here. */}

      <div role="region" aria-label="Storage cell details" data-testid="storage-details">
        {details ?? 'Focus a cell to see its details.'}
      </div>
    </section>
  );
}
