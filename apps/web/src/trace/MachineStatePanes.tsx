import { chunkWords, toHex4, trimHexZeros } from '@slotscope/domain';
import type { TraceMachineState } from '@slotscope/domain';

export interface MachineStatePanesProps {
  state: TraceMachineState;
  calldataHex: string;
  returnDataHex: string;
  atEnd: boolean;
}

/** Stack, memory, and I/O (calldata/return/storage/transient) panes. */
export function MachineStatePanes({
  state,
  calldataHex,
  returnDataHex,
  atEnd,
}: MachineStatePanesProps) {
  const stackTopFirst = [...state.stackHex].reverse();
  const memoryWords = chunkWords(state.memoryHex);
  const storageEntries = Object.entries(state.storageWrites);
  const transientEntries = Object.entries(state.transientWrites);
  return (
    <div className="ss-trace-panes">
      <div data-testid="trace-stack">
        <h3>Stack ({state.stackHex.length})</h3>
        {stackTopFirst.length === 0 ? (
          <p className="ss-trace-empty">empty</p>
        ) : (
          <ol>
            {stackTopFirst.map((wordHex, fromTop) => (
              <li key={fromTop}>
                <span className="ss-trace-slot-index">{fromTop === 0 ? 'top' : `-${fromTop}`}</span>
                <code className="ss-measured">{wordHex}</code>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div data-testid="trace-memory">
        <h3>Memory ({state.memoryHex.length / 2} B)</h3>
        {memoryWords.length === 0 ? (
          <p className="ss-trace-empty">empty</p>
        ) : (
          <ol>
            {memoryWords.map((wordHex, index) => (
              <li key={index}>
                <span className="ss-trace-slot-index">{toHex4(index * 32)}</span>
                <code className="ss-measured">{wordHex}</code>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div data-testid="trace-io">
        <h3>Calldata ({calldataHex.length / 2} B)</h3>
        <code className="ss-trace-data ss-measured">0x{calldataHex}</code>
        <h3>Return data</h3>
        {atEnd ? (
          <code className="ss-trace-data ss-measured">
            {returnDataHex.length > 0 ? `0x${returnDataHex}` : 'empty'}
          </code>
        ) : (
          <p className="ss-trace-empty">shown at the final step (not tracked mid-run in v0.2)</p>
        )}
        <h3>Storage writes ({storageEntries.length})</h3>
        {storageEntries.length === 0 ? (
          <p className="ss-trace-empty">none so far</p>
        ) : (
          <ol>
            {storageEntries.map(([slot, value]) => (
              <li key={slot}>
                <code>
                  slot 0x{trimHexZeros(slot)} = <span className="ss-measured">0x{value}</span>
                </code>
              </li>
            ))}
          </ol>
        )}
        {transientEntries.length > 0 && (
          <>
            <h3>
              Transient writes ({transientEntries.length}){' '}
              <small className="ss-transient-note">cleared at transaction end</small>
            </h3>
            <ol>
              {transientEntries.map(([slot, value]) => (
                <li key={slot}>
                  <code>
                    tslot 0x{trimHexZeros(slot)} = <span className="ss-measured">0x{value}</span>
                  </code>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </div>
  );
}
