/**
 * Shared instrument atoms. Presentation only — every prop is a measured fact
 * decided elsewhere; these components never compute or guess.
 */

const STATUS_TEXT = {
  exact: 'EXACT',
  inferred: 'INFERRED',
  unresolved: 'UNRESOLVED',
} as const;

export type ResolutionStatusText = keyof typeof STATUS_TEXT;

export function StatusPill({ status }: { status: ResolutionStatusText }) {
  return <span className={`ss-status-pill is-${status}`}>{STATUS_TEXT[status]}</span>;
}

export function MigrationBadge({ migration }: { migration: 'to-long' | 'to-short' }) {
  return (
    <span className="ss-migration-badge" data-testid="migration-badge">
      {migration === 'to-long'
        ? 'migrated: in-slot → derived storage'
        : 'migrated: derived storage → in-slot'}
    </span>
  );
}
