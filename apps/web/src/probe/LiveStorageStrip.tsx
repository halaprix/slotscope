import { useMemo } from 'react';
import type {
  ContractArtifact,
  SemanticResolution,
  StorageAccessObservation,
  StorageValueCell,
} from '@slotscope/domain';
import { padWord, trimHexZeros, wordToBigInt } from '@slotscope/domain';
import { LayoutDecodeError, decodeStorageLayout, groupCellsBySlot } from '@slotscope/layout';
import type { TraceBundle } from '../execute/useExecutionSession';

interface WriteFact {
  /** Inclusive changed byte range, LSB-indexed (byte 0 = rightmost). */
  lo: number;
  hi: number;
  newValueHex: string;
  stepIndex: number;
}

/** Latest persistent write to the slot at or before the cursor, byte-diffed. */
function writeUpToCursor(
  accesses: readonly StorageAccessObservation[],
  cursorStep: number,
): WriteFact | null {
  let fact: WriteFact | null = null;
  let previous: string | null = null;
  for (const access of accesses) {
    if (access.valueHex === null) continue;
    if (access.kind === 'sstore' && access.stepIndex <= cursorStep) {
      const next = padWord(access.valueHex);
      const before = previous === null ? null : padWord(previous);
      let lo = 0;
      let hi = 31;
      if (before !== null && before !== next) {
        const changed: number[] = [];
        for (let byte = 0; byte < 32; byte += 1) {
          const at = (31 - byte) * 2; // byte 0 is the rightmost pair
          if (before.slice(at, at + 2) !== next.slice(at, at + 2)) changed.push(byte);
        }
        if (changed.length > 0) {
          lo = Math.min(...changed);
          hi = Math.max(...changed);
        }
      }
      // First touch has no recorded previous value: the whole word is
      // honestly "written" — we cannot claim a narrower range.
      fact = { lo, hi, newValueHex: access.valueHex, stepIndex: access.stepIndex };
    }
    previous = access.valueHex;
  }
  return fact;
}

/** grid column for a byte range: byte 31 renders in column 1 (leftmost). */
function columnFor(lo: number, hi: number): string {
  return `${32 - hi} / span ${hi - lo + 1}`;
}

function shortHex(wordHex: string): string {
  const trimmed = trimHexZeros(wordHex);
  return trimmed.length > 10 ? `0x…${trimmed.slice(-4)}` : `0x${trimmed}`;
}

/**
 * The live storage strip (Variant B): one mini 32-byte band per slot the
 * call touches, pinned above the trace tabs at every cursor position. Static
 * layout cells carry owner hues; bytes written up to the cursor fill amber
 * (measured change, so the accent is honest). Keccak-derived slots have no
 * static cells — their band is the amber write plus the resolved label in
 * the cell title.
 */
export function LiveStorageStrip({
  trace,
  resolutions,
  artifact,
  cursor,
  ownerClass,
  ownerChipText,
}: {
  trace: TraceBundle;
  resolutions: readonly SemanticResolution[];
  artifact: ContractArtifact;
  cursor: number;
  ownerClass: ReadonlyMap<string, string>;
  ownerChipText: (contract: string) => string;
}) {
  const cellsBySlot = useMemo(() => {
    if (artifact.storageLayout === null) return new Map<string, StorageValueCell[]>();
    try {
      return groupCellsBySlot(decodeStorageLayout(artifact.storageLayout, () => null).items);
    } catch (error) {
      if (error instanceof LayoutDecodeError) return new Map<string, StorageValueCell[]>();
      throw error;
    }
  }, [artifact.storageLayout]);

  const observations = trace.observations;
  if (observations === null || observations.storage.length === 0) return null;

  const cursorStep = trace.encoded.steps[Math.min(cursor, trace.encoded.stepCount - 1)];
  const cursorStepIndex = cursorStep?.stepIndex ?? 0;
  const resolutionByStep = new Map(resolutions.map((r) => [r.stepIndex, r]));

  // Persistent slots the call touches, in first-touch order.
  const slots: { slotHex: string; accesses: StorageAccessObservation[] }[] = [];
  for (const access of observations.storage) {
    if (access.kind === 'tload' || access.kind === 'tstore') continue;
    const existing = slots.find((slot) => slot.slotHex === access.slotHex);
    if (existing !== undefined) existing.accesses.push(access);
    else slots.push({ slotHex: access.slotHex, accesses: [access] });
  }
  if (slots.length === 0) return null;

  let caption: string | null = null;
  let captionStep: number | null = null;

  const bands = slots.map(({ slotHex, accesses }) => {
    const slotValue = wordToBigInt(slotHex);
    const slotLabel = `0x${trimHexZeros(slotHex)}`;
    const staticCells = cellsBySlot.get(slotValue.toString()) ?? [];
    const write = writeUpToCursor(accesses, cursorStepIndex);
    if (write !== null) {
      const resolution = accesses
        .map((access) => resolutionByStep.get(access.stepIndex))
        .find((candidate) => candidate?.label != null);
      const name =
        resolution?.label ?? (staticCells.map((cell) => cell.path).join(' · ') || slotLabel);
      const latestCaption = `${slotLabel} [${write.hi}:${write.lo}] ${name} ← ${shortHex(
        padWord(write.newValueHex),
      )}`;
      if (captionStep === null || write.stepIndex > captionStep) {
        caption = latestCaption;
        captionStep = write.stepIndex;
      }
    }
    return { slotHex, slotLabel, staticCells, write, accesses };
  });

  return (
    <div className="ss-live-strip" data-testid="live-storage-strip">
      <div className="ss-live-strip-head">
        <span className="ss-strip-label">STORAGE · LIVE AT CURSOR</span>
        <span className="ss-strip-label">BYTE 31 ◄ ··· ► 0 (LSB)</span>
      </div>
      <div className="ss-live-strip-bands">
        {bands.map((band) => (
          <div key={band.slotHex} className="ss-live-slot">
            <span className={`ss-live-rail${band.write !== null ? ' is-written' : ''}`}>
              {band.slotLabel.length > 8 ? `${band.slotLabel.slice(0, 6)}…` : band.slotLabel}
            </span>
            <div className="ss-live-band">
              {band.staticCells.map((cell, index) => {
                const hi = cell.byteOffset + cell.byteLength - 1;
                const owner =
                  cell.declaringContract !== null
                    ? (ownerClass.get(cell.declaringContract) ?? '')
                    : '';
                const chip =
                  cell.declaringContract !== null
                    ? ` · ${ownerChipText(cell.declaringContract)}`
                    : '';
                return (
                  <div
                    key={index}
                    role="img"
                    className={`ss-live-cell ${owner}`}
                    style={{ gridColumn: columnFor(cell.byteOffset, hi), gridRow: 1 }}
                    title={`${cell.path}${chip} · ${cell.typeLabel} · bytes ${hi}–${cell.byteOffset}`}
                    aria-label={`${cell.path}${chip} · ${cell.typeLabel} · bytes ${hi}–${cell.byteOffset}`}
                  />
                );
              })}
              {band.staticCells.length === 0 && (
                <div
                  role="img"
                  className="ss-live-cell is-derived"
                  style={{ gridColumn: '1 / span 32', gridRow: 1 }}
                  title={`${band.slotLabel} · keccak-derived slot`}
                  aria-label={`${band.slotLabel} · keccak-derived slot`}
                />
              )}
              {band.write !== null && (
                <div
                  role="img"
                  className="ss-live-cell is-written"
                  style={{ gridColumn: columnFor(band.write.lo, band.write.hi), gridRow: 1 }}
                  title={`bytes ${band.write.hi}–${band.write.lo} written at step #${band.write.stepIndex} · new ${shortHex(padWord(band.write.newValueHex))}`}
                  aria-label={`bytes ${band.write.hi}–${band.write.lo} written at step #${band.write.stepIndex} · new ${shortHex(padWord(band.write.newValueHex))}`}
                />
              )}
            </div>
          </div>
        ))}
      </div>
      <p className="ss-live-caption">
        amber = bytes written up to the cursor
        {caption !== null && captionStep !== null && (
          <>
            {' '}
            · <span className="ss-measured">{caption}</span> at step #{captionStep}
          </>
        )}
        {caption === null && ' · no bytes written up to this cursor'}
      </p>
    </div>
  );
}
