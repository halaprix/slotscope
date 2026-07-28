import { useMemo } from 'react';
import type {
  EncodedTrace,
  SemanticResolution,
  StorageAccessObservation,
  TraceObservations,
} from '@slotscope/domain';
import {
  renderSlotExpr,
  replayToCursor,
  stepNext,
  stepOut,
  stepOver,
  stepPrev,
} from '@slotscope/executor';

export interface TracePaneProps {
  trace: EncodedTrace;
  /** Calldata of the traced call (hex, no 0x). Constant for the run. */
  calldataHex: string;
  /** Final return data of the run (hex, no 0x). */
  returnDataHex: string;
  observations?: TraceObservations | null;
  resolutions?: readonly SemanticResolution[];
  cursor: number;
  onCursor: (cursor: number) => void;
}

const STATUS_CHIP: Record<SemanticResolution['status'], string> = {
  exact: 'EXACT',
  inferred: 'INFERRED',
  unresolved: 'UNRESOLVED',
};

/** Previous known value of the same slot within this trace (for byte diffs). */
function previousValue(
  observations: TraceObservations,
  access: StorageAccessObservation,
): string | null {
  let latest: string | null = null;
  for (const other of observations.storage) {
    if (other.stepIndex >= access.stepIndex) break;
    if (other.slotHex === access.slotHex && other.valueHex !== null) latest = other.valueHex;
  }
  return latest;
}

/** 32 byte cells; changed bytes highlighted. Old row omitted when unknown. */
function ByteDiff({ oldHex, newHex }: { oldHex: string | null; newHex: string }) {
  const next = newHex.padStart(64, '0');
  const previous = oldHex?.padStart(64, '0') ?? null;
  const cells = Array.from({ length: 32 }, (_, i) => {
    const byteNew = next.slice(i * 2, i * 2 + 2);
    const byteOld = previous?.slice(i * 2, i * 2 + 2) ?? null;
    return { byteNew, byteOld, changed: byteOld !== null && byteOld !== byteNew };
  });
  return (
    <div className="ss-bytediff" data-testid="byte-diff">
      {previous === null ? (
        <p className="ss-trace-empty">previous value unknown (first touch in this trace)</p>
      ) : (
        <code className="ss-bytediff-row" aria-label="previous value">
          {cells.map((cell, i) => (
            <span key={i} className={cell.changed ? 'is-changed-old' : ''}>
              {cell.byteOld}
            </span>
          ))}
        </code>
      )}
      <code className="ss-bytediff-row" aria-label="new value">
        {cells.map((cell, i) => (
          <span key={i} className={cell.changed ? 'is-changed-new' : ''}>
            {cell.byteNew}
          </span>
        ))}
      </code>
    </div>
  );
}

function chunkWords(hex: string): string[] {
  const words: string[] = [];
  for (let i = 0; i < hex.length; i += 64) words.push(hex.slice(i, i + 64));
  return words;
}

/**
 * Machine state at the cursor (X5): the state BEFORE the cursor step
 * executes, replayed from keyframes + deltas. Stack is shown top-first.
 * Calldata is constant per run; return data is a run-level fact shown at the
 * final cursor — mid-run values after nested calls are not tracked in v0.2
 * and are labeled as such (honest degradation, no invented state).
 */
export function TracePane({
  trace,
  calldataHex,
  returnDataHex,
  observations = null,
  resolutions = [],
  cursor,
  onCursor,
}: TracePaneProps) {
  const resolutionByStep = new Map(resolutions.map((r) => [r.stepIndex, r]));
  const step = trace.steps[cursor];
  const state = useMemo(() => replayToCursor(trace, cursor), [trace, cursor]);
  const stackTopFirst = [...state.stackHex].reverse();
  const memoryWords = chunkWords(state.memoryHex);
  const storageEntries = Object.entries(state.storageWrites);
  const transientEntries = Object.entries(state.transientWrites);
  const atEnd = cursor === trace.stepCount - 1;

  if (step === undefined) return null;

  return (
    <div className="ss-trace" data-testid="trace-pane">
      {trace.truncatedStepCount > 0 && (
        <p role="note" data-testid="trace-truncated" className="ss-trace-truncated">
          Memory guard: showing the first {trace.stepCount.toLocaleString('en-US')} steps;{' '}
          {trace.truncatedStepCount.toLocaleString('en-US')} further steps executed but were not
          recorded.
        </p>
      )}
      <div className="ss-trace-scrub">
        <div className="ss-trace-steppers" role="group" aria-label="Step modes">
          <button type="button" onClick={() => onCursor(0)} aria-label="Jump to start">
            |&#x25C0;
          </button>
          <button
            type="button"
            onClick={() => onCursor(stepPrev(trace.steps, cursor))}
            aria-label="Step back"
          >
            &#x25C0;
          </button>
          <button
            type="button"
            onClick={() => onCursor(stepNext(trace.steps, cursor))}
            aria-label="Step in"
          >
            &#x25B6;
          </button>
          <button
            type="button"
            onClick={() => onCursor(stepOver(trace.steps, cursor))}
            aria-label="Step over"
          >
            &#x25B6;&#x25B6;
          </button>
          <button
            type="button"
            onClick={() => onCursor(stepOut(trace.steps, cursor))}
            aria-label="Step out"
          >
            &#x25B6;|
          </button>
          <button
            type="button"
            onClick={() => onCursor(trace.stepCount - 1)}
            aria-label="Jump to end"
          >
            &#x25B6;&#x25B6;|
          </button>
        </div>
        <label>
          Step{' '}
          <input
            type="range"
            min={0}
            max={trace.stepCount - 1}
            value={cursor}
            aria-label="Trace cursor"
            onChange={(event) => onCursor(Number(event.target.value))}
          />
        </label>
        <code data-testid="trace-cursor-facts">
          #{step.stepIndex} · frame {step.frameId} · depth {step.depth} · pc 0x
          {step.pc.toString(16).padStart(4, '0')} ·{' '}
          <span className="ss-measured">{step.opcode}</span> · gas{' '}
          {step.gasLeft.toLocaleString('en-US')}
        </code>
      </div>

      <div className="ss-trace-panes">
        <div data-testid="trace-stack">
          <h3>Stack ({state.stackHex.length})</h3>
          {stackTopFirst.length === 0 ? (
            <p className="ss-trace-empty">empty</p>
          ) : (
            <ol>
              {stackTopFirst.map((wordHex, fromTop) => (
                <li key={fromTop}>
                  <span className="ss-trace-slot-index">
                    {fromTop === 0 ? 'top' : `-${fromTop}`}
                  </span>
                  <code className="ss-measured">{wordHex}</code>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div data-testid="trace-memory">
          <h3>Memory ({state.memoryHex.length / 2} B)</h3>
          {memoryWords.length === 0 ? (
            <p className="ss-trace-empty">empty</p>
          ) : (
            <ol>
              {memoryWords.map((wordHex, index) => (
                <li key={index}>
                  <span className="ss-trace-slot-index">
                    0x{(index * 32).toString(16).padStart(4, '0')}
                  </span>
                  <code className="ss-measured">{wordHex}</code>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div data-testid="trace-io">
          <h3>Calldata ({calldataHex.length / 2} B)</h3>
          <code className="ss-trace-data ss-measured">0x{calldataHex}</code>
          <h3>Return data</h3>
          {atEnd ? (
            <code className="ss-trace-data ss-measured">
              {returnDataHex.length > 0 ? `0x${returnDataHex}` : 'empty'}
            </code>
          ) : (
            <p className="ss-trace-empty">shown at the final step (not tracked mid-run in v0.2)</p>
          )}
          <h3>Storage writes ({storageEntries.length})</h3>
          {storageEntries.length === 0 ? (
            <p className="ss-trace-empty">none so far</p>
          ) : (
            <ol>
              {storageEntries.map(([slot, value]) => (
                <li key={slot}>
                  <code>
                    slot 0x{slot.replace(/^0+(?=.)/, '')} ={' '}
                    <span className="ss-measured">0x{value}</span>
                  </code>
                </li>
              ))}
            </ol>
          )}
          {transientEntries.length > 0 && (
            <>
              <h3>
                Transient writes ({transientEntries.length}){' '}
                <small className="ss-transient-note">cleared at transaction end</small>
              </h3>
              <ol>
                {transientEntries.map(([slot, value]) => (
                  <li key={slot}>
                    <code>
                      tslot 0x{slot.replace(/^0+(?=.)/, '')} ={' '}
                      <span className="ss-measured">0x{value}</span>
                    </code>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </div>

      {observations !== null && observations.storage.length > 0 && (
        <div data-testid="trace-observations">
          <h3>Storage accesses ({observations.storage.length})</h3>
          <ol>
            {observations.storage.map((access, index) => {
              const resolution = resolutionByStep.get(access.stepIndex);
              const oldValue =
                access.kind === 'sstore' || access.kind === 'tstore'
                  ? previousValue(observations, access)
                  : null;
              return (
                <li key={index} className="ss-obs">
                  <div className="ss-obs-head">
                    <button
                      type="button"
                      className={access.stepIndex === cursor ? 'is-trace' : ''}
                      onClick={() => onCursor(access.stepIndex)}
                      aria-label={`Jump to step ${access.stepIndex}: ${access.kind} slot`}
                    >
                      <span className="ss-trace-slot-index">#{access.stepIndex}</span>
                      <code>
                        {access.kind.toUpperCase()}{' '}
                        <span className={access.cold ? 'ss-obs-cold' : 'ss-obs-warm'}>
                          {access.cold ? 'cold' : 'warm'}
                        </span>{' '}
                        slot 0x{access.slotHex.replace(/^0+(?=.)/, '').slice(0, 16)}
                        {access.slotHex.replace(/^0+(?=.)/, '').length > 16 ? '…' : ''} ={' '}
                        <span className="ss-measured">{renderSlotExpr(access.slotExpr)}</span>
                      </code>
                    </button>
                    {resolution !== undefined && (
                      <span className={`ss-status-pill is-${resolution.status}`}>
                        {STATUS_CHIP[resolution.status]}
                      </span>
                    )}
                    {resolution?.label != null && (
                      <code className="ss-obs-label ss-measured">{resolution.label}</code>
                    )}
                    {resolution?.migration != null && (
                      <span className="ss-migration-badge" data-testid="migration-badge">
                        {resolution.migration === 'to-long'
                          ? 'migrated: in-slot → derived storage'
                          : 'migrated: derived storage → in-slot'}
                      </span>
                    )}
                  </div>
                  {resolution !== undefined && (
                    <details className="ss-obs-details">
                      <summary>why</summary>
                      {resolution.accessCostNote !== null && (
                        <p className="ss-obs-cost">{resolution.accessCostNote}</p>
                      )}
                      {resolution.decodedValues.length > 0 && (
                        <ul className="ss-obs-values">
                          {resolution.decodedValues.map((value, i) => (
                            <li key={i}>
                              <code>
                                {value.path} ({value.typeLabel}) ={' '}
                                <span className="ss-measured">{value.display}</span>
                              </code>
                            </li>
                          ))}
                        </ul>
                      )}
                      <KeccakFlow reasoning={resolution.reasoning} />
                      {(access.kind === 'sstore' || access.kind === 'tstore') &&
                        access.valueHex !== null && (
                          <ByteDiff oldHex={oldValue} newHex={access.valueHex} />
                        )}
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}

/** MAX depth shown before the flow collapses (roadmap cut-line: 3 levels). */
const KECCAK_FLOW_MAX_DEPTH = 3;

/** The derivation chain rendered as nested flow levels. */
function KeccakFlow({ reasoning }: { reasoning: SemanticResolution['reasoning'] }) {
  const shown = reasoning.filter((node) => node.depth < KECCAK_FLOW_MAX_DEPTH);
  const collapsed = reasoning.length - shown.length;
  return (
    <ol className="ss-keccak-flow" data-testid="keccak-flow">
      {shown.map((node, index) => (
        <li key={index} data-depth={node.depth} style={{ marginLeft: node.depth * 14 }}>
          <span aria-hidden="true" className="ss-flow-tick">
            {node.depth > 0 ? '└ ' : ''}
          </span>
          {node.fact}
          {node.stepIndex !== undefined && <small> (step {node.stepIndex})</small>}
        </li>
      ))}
      {collapsed > 0 && (
        <li className="ss-flow-collapsed" data-testid="keccak-flow-collapsed">
          … {collapsed} deeper hop{collapsed === 1 ? '' : 's'} collapsed
        </li>
      )}
    </ol>
  );
}
