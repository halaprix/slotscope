import { useMemo } from 'react';
import type { EncodedTrace, SemanticResolution, TraceObservations } from '@slotscope/domain';
import { replayToCursor } from '@slotscope/executor';
import { MachineStatePanes } from './MachineStatePanes.tsx';
import { ObservationList } from './ObservationList.tsx';
import { TraceScrubber } from './TraceScrubber.tsx';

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
  // A restored session may carry any cursor the schema allows — clamp to
  // the trace we actually have before ANY replay math can range-error.
  const boundedCursor = Math.min(Math.max(cursor, 0), trace.stepCount - 1);
  const step = trace.steps[boundedCursor];
  const state = useMemo(() => replayToCursor(trace, boundedCursor), [trace, boundedCursor]);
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
      <TraceScrubber trace={trace} cursor={boundedCursor} onCursor={onCursor} />
      <MachineStatePanes
        state={state}
        calldataHex={calldataHex}
        returnDataHex={returnDataHex}
        atEnd={boundedCursor === trace.stepCount - 1}
      />
      {observations !== null && observations.storage.length > 0 && (
        <ObservationList
          observations={observations}
          resolutions={resolutions}
          cursor={boundedCursor}
          onCursor={onCursor}
        />
      )}
    </div>
  );
}
