import type { SemanticResolution } from '@slotscope/domain';
import { MigrationBadge, StatusPill } from '@slotscope/ui';

/**
 * The write log (S5): every persistent or transient write the last traced
 * execution performed, in the order it performed them.
 *
 * It deliberately does NOT group by variable. The storage grid above is the
 * map — declared slots with their reserved heads and keccak-derived children —
 * and two maps of the same state, ordered differently, make a reader work out
 * which one to believe. This answers the other question: what happened, and in
 * what order. A repeated write to one slot appears once per write, because the
 * sequence is the point.
 *
 * Also how initializer values become visible: a constructor is an execution
 * like any other, so its writes appear here immediately after deploy — never
 * parsed from source, only measured.
 */
export function RuntimeStorage({
  resolutions,
  origin = 'call',
}: {
  resolutions: readonly SemanticResolution[];
  /** What produced these writes, for an honest heading. */
  origin?: 'constructor' | 'call';
}) {
  const writes = resolutions.filter((r) => r.kind === 'sstore' || r.kind === 'tstore');
  if (writes.length === 0) return null;

  return (
    <section aria-label="Runtime storage" className="ss-runtime-storage" tabIndex={0}>
      <h3>
        Writes in order ({origin === 'constructor' ? 'from the constructor' : 'last traced call'})
      </h3>
      <ol className="ss-runtime-log">
        {writes.map((resolution) => (
          <li key={resolution.accessId} data-testid="runtime-write">
            <span className="ss-runtime-step">step {resolution.stepIndex}</span>{' '}
            <StatusPill status={resolution.status} />{' '}
            <code>
              {resolution.label ?? 'unresolved slot'}
              {resolution.kind === 'tstore' && (
                <span className="ss-runtime-step"> · transient</span>
              )}
              {resolution.decodedValues.length > 0 && (
                <>
                  {' = '}
                  <span className="ss-measured">
                    {resolution.decodedValues.map((value) => value.display).join(' · ')}
                  </span>
                </>
              )}
            </code>
            {resolution.migration !== null && <MigrationBadge migration={resolution.migration} />}
          </li>
        ))}
      </ol>
    </section>
  );
}
