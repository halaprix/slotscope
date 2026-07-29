import type {
  SemanticResolution,
  StorageAccessObservation,
  TraceObservations,
} from '@slotscope/domain';
import { padWord, trimHexZeros } from '@slotscope/domain';
import { renderSlotExpr } from '@slotscope/executor';
import { MigrationBadge, StatusPill } from '@slotscope/ui';

export interface ObservationListProps {
  observations: TraceObservations;
  resolutions: readonly SemanticResolution[];
  cursor: number;
  onCursor: (cursor: number) => void;
}

/** The storage-access list with pills, labels, badges, and expandable why. */
export function ObservationList({
  observations,
  resolutions,
  cursor,
  onCursor,
}: ObservationListProps) {
  const resolutionByStep = new Map(resolutions.map((r) => [r.stepIndex, r]));
  return (
    <div data-testid="trace-observations">
      <h3>
        Storage accesses ({observations.storage.length})
        <span className="ss-res-legend" data-testid="resolution-legend">
          <span className="ss-status-pill is-exact">exact</span>
          <span className="ss-status-pill is-inferred">inferred</span>
          <span className="ss-status-pill is-unresolved">unresolved</span>
        </span>
      </h3>
      <ol>
        {observations.storage.map((access, index) => {
          const resolution = resolutionByStep.get(access.stepIndex);
          return (
            <ObservationRow
              key={index}
              access={access}
              resolution={resolution}
              cursor={cursor}
              onCursor={onCursor}
            />
          );
        })}
      </ol>
    </div>
  );
}

function ObservationRow({
  access,
  resolution,
  cursor,
  onCursor,
}: {
  access: StorageAccessObservation;
  resolution: SemanticResolution | undefined;
  cursor: number;
  onCursor: (cursor: number) => void;
}) {
  return (
    <li className="ss-obs">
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
            slot 0x{trimHexZeros(access.slotHex).slice(0, 16)}
            {trimHexZeros(access.slotHex).length > 16 ? '…' : ''} ={' '}
            <span className="ss-measured">{renderSlotExpr(access.slotExpr)}</span>
          </code>
        </button>
        {resolution !== undefined && <StatusPill status={resolution.status} />}
        {resolution?.label != null && (
          <code className="ss-obs-label ss-measured">{resolution.label}</code>
        )}
        {resolution?.migration != null && <MigrationBadge migration={resolution.migration} />}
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
          {(access.kind === 'sstore' || access.kind === 'tstore') && access.valueHex !== null && (
            <ByteDiff oldHex={resolution.previousValueHex} newHex={access.valueHex} />
          )}
        </details>
      )}
    </li>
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

/** 32 byte cells; changed bytes highlighted. Old row omitted when unknown. */
function ByteDiff({ oldHex, newHex }: { oldHex: string | null; newHex: string }) {
  const next = padWord(newHex);
  const previous = oldHex === null ? null : padWord(oldHex);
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
