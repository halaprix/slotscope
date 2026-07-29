import { TraceScrubber } from '../trace/TraceScrubber';
import type { CallOutcome, TraceBundle } from '../execute/useExecutionSession';

/**
 * The cockpit bar (Variant B): full-width, fixed-height trace controls —
 * steppers, scrubber, cursor facts, and the outcome line. Visible whenever a
 * trace exists, in both probe modes, so stepping never scrolls the face.
 */
export function CockpitBar({
  trace,
  outcome,
  cursor,
  onCursor,
}: {
  trace: TraceBundle;
  outcome: CallOutcome | null;
  cursor: number;
  onCursor: (cursor: number) => void;
}) {
  const boundedCursor = Math.min(Math.max(cursor, 0), trace.encoded.stepCount - 1);
  return (
    <div className="ss-cockpit" data-testid="cockpit-bar">
      <span className="ss-strip-label">COCKPIT</span>
      <TraceScrubber trace={trace.encoded} cursor={boundedCursor} onCursor={onCursor} />
      {outcome !== null && (
        <span className="ss-cockpit-outcome" data-testid="execution-outcome">
          {outcome.fnName} {outcome.success ? 'succeeded' : 'reverted'} ·{' '}
          {outcome.gasUsed.toLocaleString('en-US')} gas ·{' '}
          {outcome.stepCount.toLocaleString('en-US')} steps
          {outcome.success && (
            <>
              {' '}
              · returns{' '}
              {outcome.decoded.length === 0
                ? '()'
                : outcome.decoded.map((value, index) => (
                    <span key={index}>
                      {index > 0 && ', '}
                      {value.type}: <span className="ss-measured">{value.display}</span>
                    </span>
                  ))}
            </>
          )}
          {!outcome.success && ' · see Forensics'}
        </span>
      )}
    </div>
  );
}
