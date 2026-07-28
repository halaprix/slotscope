import type { ContractArtifact, LogObservation } from '@slotscope/domain';
import { trimHexZeros } from '@slotscope/domain';
import { decodeEventLog, type AbiEvent } from '@slotscope/executor';

/**
 * Event/log panel (v1.0): every LOG emission of the traced call, decoded
 * against the selected artifact's ABI when topic0 matches — the honest raw
 * topics/data otherwise. Each row links to its emitting trace step.
 */
export function EventsPanel({
  logs,
  artifact,
  onJump,
}: {
  logs: readonly LogObservation[];
  artifact: ContractArtifact;
  onJump: (stepIndex: number) => void;
}) {
  if (logs.length === 0) return null;
  const events = artifact.abi.filter((item) => item.type === 'event') as unknown as AbiEvent[];
  return (
    <div data-testid="events-panel" className="ss-events">
      <h3>Events ({logs.length})</h3>
      <ol>
        {logs.map((log, index) => {
          const decoded = decodeEventLog(events, log);
          return (
            <li key={index}>
              <button
                type="button"
                onClick={() => onJump(log.stepIndex)}
                aria-label={`Jump to step ${log.stepIndex}: event emission`}
              >
                <span className="ss-trace-slot-index">#{log.stepIndex}</span>
                {decoded !== null ? (
                  <code>
                    {decoded.name}(
                    {decoded.fields.map((field, i) => (
                      <span key={i}>
                        {i > 0 && ', '}
                        {field.name}
                        {field.indexed ? ' [indexed]' : ''} ={' '}
                        <span className="ss-measured">{field.display}</span>
                      </span>
                    ))}
                    )
                  </code>
                ) : (
                  <code>
                    LOG{log.topicsHex.length}{' '}
                    {log.topicsHex.map((topic, i) => (
                      <span key={i}>
                        topic{i} 0x{trimHexZeros(topic).slice(0, 16)}…{' '}
                      </span>
                    ))}
                    data <span className="ss-measured">0x{log.dataHex || '(empty)'}</span>
                  </code>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
