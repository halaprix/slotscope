import type { SemanticResolution } from '@slotscope/domain';

/**
 * Runtime storage grouping (S5): the slots the last traced call actually
 * wrote, grouped under the static variable they derive from and carrying
 * their resolved labels — the runtime companion to the static grid.
 */
export function RuntimeStorage({ resolutions }: { resolutions: readonly SemanticResolution[] }) {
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
    <section aria-label="Runtime storage" className="ss-runtime-storage">
      <h3>Runtime storage (last traced call)</h3>
      {[...groups.entries()].map(([groupName, byLabel]) => (
        <div key={groupName} className="ss-runtime-group" data-testid="runtime-group">
          <span className="ss-runtime-var">{groupName}</span>
          <ul>
            {[...byLabel.values()].map((resolution) => (
              <li key={resolution.accessId}>
                <span className={`ss-status-pill is-${resolution.status}`}>
                  {resolution.status.toUpperCase()}
                </span>{' '}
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
                  <span className="ss-migration-badge">
                    {resolution.migration === 'to-long' ? 'migrated → long' : 'migrated → short'}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
