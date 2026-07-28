import { useMemo, useRef, useState } from 'react';
import type { ContractArtifact } from '@slotscope/domain';
import { LayoutDecodeError, decodeStorageLayout } from '@slotscope/layout';
import { buildRows, type RowSegment } from './buildRows';

export interface StorageGridProps {
  artifact: ContractArtifact | null;
  declaringContracts: Readonly<Record<number, string>>;
  /** contract name → owner suffix ('a'|'b'|'c'), shared with the editor spine. */
  ownerSuffixByContract?: ReadonlyMap<string, string>;
}

const OWNER_CLASSES = ['owner-a', 'owner-b', 'owner-c'];

function segmentAria(segment: RowSegment, slot: bigint): string {
  if (segment.kind === 'gap') {
    return `Slot ${slot}, bytes ${segment.fromByte}–${segment.toByte}: unused`;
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
export function StorageGrid({
  artifact,
  declaringContracts,
  ownerSuffixByContract,
}: StorageGridProps) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [focusPos, setFocusPos] = useState<[number, number]>([0, 0]);
  const [details, setDetails] = useState<string | null>(null);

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
    row = Math.min(Math.max(row + rowDelta, 0), decoded.rows.length - 1);
    const segments = decoded.rows[row]?.segments ?? [];
    if (absolute === 'home') cellIndex = 0;
    else if (absolute === 'end') cellIndex = segments.length - 1;
    else cellIndex = Math.min(Math.max(cellIndex + cellDelta, 0), segments.length - 1);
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

  function openDetails(segment: RowSegment, slot: bigint) {
    setDetails(segmentAria(segment, slot));
  }

  return (
    <section aria-label="Storage">
      <h2>Storage</h2>
      <p data-testid="byte-direction-legend">
        Byte direction: offset 0 is the least-significant (rightmost) byte of each slot; byte 31 is
        leftmost.
      </p>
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
        aria-rowcount={decoded.rows.length}
        className="storage-grid"
        ref={gridRef}
        onKeyDown={onKeyDown}
      >
        {decoded.rows.map((row, rowIndex) => (
          <div role="row" key={row.slot.toString()} className="storage-row">
            <div role="rowheader" className="storage-slot-label">
              slot {row.slot.toString()}
            </div>
            {row.segments.map((segment, cellIndex) => {
              const isFocused = focusPos[0] === rowIndex && focusPos[1] === cellIndex;
              // Explicit gridRow: segments arrive in ascending byte order but
              // render right-to-left, so auto-placement would wrap them.
              const style =
                segment.kind === 'value'
                  ? {
                      gridColumn: gridColumn(segment.cell.byteOffset, segment.cell.byteLength),
                      gridRow: 1,
                    }
                  : {
                      gridColumn: gridColumn(
                        segment.fromByte,
                        segment.toByte - segment.fromByte + 1,
                      ),
                      gridRow: 1,
                    };
              const cls =
                segment.kind === 'value'
                  ? `storage-cell ss-emphasis ${
                      segment.cell.declaringContract !== null
                        ? (ownerClass.get(segment.cell.declaringContract) ?? '')
                        : ''
                    }`
                  : 'storage-cell storage-gap';
              return (
                <div
                  role="gridcell"
                  key={cellIndex}
                  data-grid-pos={`${rowIndex}:${cellIndex}`}
                  tabIndex={isFocused ? 0 : -1}
                  className={cls}
                  style={style}
                  aria-label={segmentAria(segment, row.slot)}
                  onFocus={() => {
                    setFocusPos([rowIndex, cellIndex]);
                    openDetails(segment, row.slot);
                  }}
                  onClick={() => {
                    setFocusPos([rowIndex, cellIndex]);
                    openDetails(segment, row.slot);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      openDetails(segment, row.slot);
                    }
                  }}
                >
                  {segment.kind === 'value' ? (
                    <span className="storage-cell-text">
                      {segment.cell.path}
                      {segment.cell.declaringContract !== null && (
                        <small> ({segment.cell.declaringContract})</small>
                      )}
                    </span>
                  ) : (
                    <span aria-hidden="true" />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {decoded.collapsed.length > 0 && (
        <div data-testid="collapsed-spans">
          <h3>Not expanded</h3>
          <ul>
            {decoded.collapsed.map((span) => (
              <li key={span.path}>
                {span.path} ({span.typeLabel}): starts at slot {span.startSlot.toString()}, exactly{' '}
                {span.numberOfBytes.toString()} bytes —{' '}
                {span.reason === 'materialization-limit'
                  ? 'collapsed by the materialization guard'
                  : 'expansion unavailable in v0.1'}
                .
              </li>
            ))}
          </ul>
        </div>
      )}

      <div role="region" aria-label="Storage cell details" data-testid="storage-details">
        {details ?? 'Focus a cell to see its details.'}
      </div>
    </section>
  );
}
