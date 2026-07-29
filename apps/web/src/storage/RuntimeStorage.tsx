import type { SemanticResolution } from '@slotscope/domain';
import { MigrationBadge, StatusPill } from '@slotscope/ui';

/**
 * Runtime storage grouping (S5): the slots the last traced execution
 * actually wrote, grouped under the static variable they derive from and
 * carrying their resolved labels — the runtime companion to the static
 * grid. Also how initializer values become visible: a constructor is an
 * execution like any other, so its writes appear here immediately after
 * deploy — never parsed from source, only measured.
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

  const groups = new Map<string, Map<string, SemanticResolution>>();
  for (const resolution of writes) {
    const groupKey = resolution.baseVariable ?? '(unresolved)';
    const labelKey = resolution.label ?? `raw ${resolution.accessId}`;
    const group = groups.get(groupKey) ?? new Map<string, SemanticResolution>();
    group.set(labelKey, resolution); // later writes replace earlier: last value wins
    groups.set(groupKey, group);
  }

  return (
    <section aria-label="Runtime storage" className="ss-runtime-storage" tabIndex={0}>
      <h3>
        Runtime storage ({origin === 'constructor' ? 'from the constructor' : 'last traced call'})
      </h3>
      {[...groups.entries()].map(([groupName, byLabel]) => (
        <div key={groupName} className="ss-runtime-group" data-testid="runtime-group">
          <span className="ss-runtime-var">{groupName}</span>
          <ul>
            {[...byLabel.values()].map((resolution) => (
              <li key={resolution.accessId}>
                <StatusPill status={resolution.status} />{' '}
                <code>
                  {resolution.label ?? 'unresolved slot'}
                  {resolution.decodedValues.length > 0 && (
                    <>
                      {' = '}
                      <span className="ss-measured">
                        {resolution.decodedValues.map((value) => value.display).join(' · ')}
                      </span>
                    </>
                  )}
                </code>
                {resolution.migration !== null && (
                  <MigrationBadge migration={resolution.migration} />
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
