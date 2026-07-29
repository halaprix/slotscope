import { toHex4 } from '@slotscope/domain';
import type { CallOutcome } from '../execute/useExecutionSession';

/** The Forensics tab: revert decode for the last call, or the honest "no
 *  revert data" line after a success. Moved verbatim from the old pane. */
export function ForensicsView({
  outcome,
  onJump,
  traceStepCount,
}: {
  outcome: CallOutcome | null;
  onJump: (stepIndex: number) => void;
  traceStepCount: number;
}) {
  if (outcome === null) {
    return <p className="ss-trace-empty">run a call to collect forensics</p>;
  }
  if (outcome.success || outcome.forensics === null) {
    return <p className="ss-trace-empty">call succeeded — no revert data to decode</p>;
  }
  const forensics = outcome.forensics;
  return (
    <div data-testid="revert-forensics" className="ss-revert">
      <p role="alert">{outcome.errorMessage}</p>
      <p className="ss-revert-decoded">
        {forensics.kind === 'error-string' && (
          <>
            revert reason: <span className="ss-measured">&quot;{forensics.decoded}&quot;</span>
          </>
        )}
        {forensics.kind === 'panic' && <span className="ss-measured">{forensics.decoded}</span>}
        {forensics.kind === 'custom-error' && (
          <>
            <span className="ss-measured">{forensics.decoded}</span>
            {forensics.decoded?.startsWith('unknown') === true &&
              ' — not declared in this ABI; raw data below'}
          </>
        )}
        {forensics.kind === 'empty' && 'revert() with no returndata'}
        {forensics.kind === 'halt' &&
          `halted without REVERT: ${forensics.decoded ?? 'unknown cause'}`}
        {forensics.kind === 'raw' && 'unparseable returndata (raw below)'}
      </p>
      {(forensics.kind === 'custom-error' || forensics.kind === 'raw') && (
        <code className="ss-trace-data">0x{forensics.returnDataHex}</code>
      )}
      {forensics.step !== null && (
        <p className="ss-revert-origin">
          at step #{forensics.step.stepIndex} ·{' '}
          <span className="ss-measured">{forensics.step.opcode}</span> · pc{' '}
          {toHex4(forensics.step.pc)} · frame depth {forensics.step.depth}
          {forensics.step.stepIndex < traceStepCount && (
            <>
              {' '}
              <button
                type="button"
                data-testid="jump-to-revert"
                onClick={() => onJump(forensics.step!.stepIndex)}
              >
                Jump to reverting step
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}
