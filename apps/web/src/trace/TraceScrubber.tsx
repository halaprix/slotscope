import type { EncodedTrace } from '@slotscope/domain';
import { toHex4 } from '@slotscope/domain';
import { stepNext, stepOut, stepOver, stepPrev } from '@slotscope/executor';

export interface TraceScrubberProps {
  trace: EncodedTrace;
  cursor: number;
  onCursor: (cursor: number) => void;
}

/** Stepper buttons, range scrubber, and the cursor fact line. */
export function TraceScrubber({ trace, cursor, onCursor }: TraceScrubberProps) {
  const step = trace.steps[cursor];
  if (step === undefined) return null;
  return (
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
        #{step.stepIndex} · frame {step.frameId} · depth {step.depth} · pc {toHex4(step.pc)} ·{' '}
        <span className="ss-measured">{step.opcode}</span> · gas{' '}
        {step.gasLeft.toLocaleString('en-US')}
      </code>
    </div>
  );
}
