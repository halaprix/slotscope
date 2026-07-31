import { useMemo } from 'react';
import type { CompilationResult, ContractArtifact } from '@slotscope/domain';
import { replayToCursor } from '@slotscope/executor';
import type { useExecutionSession } from '../execute/useExecutionSession';
import { EventsPanel } from '../execute/EventsPanel';
import { RuntimeStorage } from '../storage/RuntimeStorage';
import { StorageGrid } from '../storage/StorageGrid';
import { buildRuntimeView } from '../storage/runtimeView';
import { MachineStatePanes } from '../trace/MachineStatePanes';
import { ObservationList } from '../trace/ObservationList';
import { ForensicsView } from './ForensicsView';
import { LiveStorageStrip } from './LiveStorageStrip';

export type ProbeMode = 'storage' | 'transient' | 'trace';
export type ProbeTab = 'accesses' | 'state' | 'events' | 'forensics';

/**
 * The probe pane (Variant B): the third workbench pane, mode-switched
 * between the static Storage view and the Trace view. In Trace mode the
 * live storage strip stays pinned above the detail tabs at every cursor
 * position — stepping never loses the storage picture.
 */
export function ProbePane({
  result,
  artifact,
  session,
  mode,
  onMode,
  tab,
  onTab,
  ownerSuffixByContract,
  ownerClass,
  ownerChipText,
}: {
  result: CompilationResult;
  artifact: ContractArtifact | null;
  session: ReturnType<typeof useExecutionSession>;
  mode: ProbeMode;
  onMode: (mode: ProbeMode) => void;
  tab: ProbeTab;
  onTab: (tab: ProbeTab) => void;
  ownerSuffixByContract: ReadonlyMap<string, string>;
  ownerClass: ReadonlyMap<string, string>;
  ownerChipText: (contract: string) => string;
}) {
  const { trace, traceOrigin, cursor, setCursor, resolutions, outcome, callCount } = session;
  // Transient storage is a separate address space: its own layout, its own
  // runtime view, never merged with the persistent grid.
  const transientLayout = artifact?.transientStorageLayout ?? null;
  const hasTransient = (transientLayout?.storage.length ?? 0) > 0;
  const transientArtifact = useMemo(
    () =>
      artifact === null || transientLayout === null
        ? null
        : { ...artifact, storageLayout: transientLayout },
    [artifact, transientLayout],
  );
  const effectiveMode: ProbeMode =
    mode === 'transient' && hasTransient ? mode : trace === null ? 'storage' : mode;
  const boundedCursor =
    trace === null ? 0 : Math.min(Math.max(cursor, 0), trace.encoded.stepCount - 1);

  const machineState = useMemo(
    () => (trace === null ? null : replayToCursor(trace.encoded, boundedCursor)),
    [trace, boundedCursor],
  );

  const transientRuntime = useMemo(
    () => buildRuntimeView(trace, resolutions, boundedCursor, 'transient'),
    [trace, resolutions, boundedCursor],
  );

  const storageRuntime = useMemo(
    () => buildRuntimeView(trace, resolutions, boundedCursor),
    [trace, resolutions, boundedCursor],
  );

  const accessCount = trace?.observations?.storage.length ?? 0;
  const eventCount = trace?.logs.length ?? 0;

  const modeButton = (id: ProbeMode, label: string, disabled = false) => (
    <button
      type="button"
      role="tab"
      aria-selected={effectiveMode === id}
      className={effectiveMode === id ? 'is-active' : ''}
      disabled={disabled}
      onClick={() => onMode(id)}
    >
      {label}
    </button>
  );

  const tabButton = (id: ProbeTab, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      className={tab === id ? 'is-active' : ''}
      onClick={() => onTab(id)}
    >
      {label}
    </button>
  );

  return (
    <section aria-label="Probe" className="ss-pane ss-probe" data-pane="probe">
      <div className="ss-pane-head">
        <div role="tablist" aria-label="Probe pane mode" className="ss-probe-modes">
          {modeButton('storage', 'Storage')}
          {/* Present only when the contract declares transient variables, so the
              control itself is compiler truth rather than a UI guess. */}
          {hasTransient && modeButton('transient', 'Transient')}
          {modeButton('trace', 'Trace', trace === null)}
        </div>
        {outcome !== null && (
          <span className="ss-pane-meta">
            CALL #{Math.max(callCount, 1)} · {outcome.fnName}()
          </span>
        )}
        {outcome === null && traceOrigin === 'constructor' && (
          <span className="ss-pane-meta">DEPLOY · constructor</span>
        )}
      </div>

      {effectiveMode === 'storage' && (
        <div className="ss-probe-body">
          <StorageGrid
            key={`sto-${result.jobId}`}
            artifact={artifact}
            declaringContracts={result.declaringContracts}
            ownerSuffixByContract={ownerSuffixByContract}
            runtime={storageRuntime}
          />
          <RuntimeStorage resolutions={resolutions} origin={traceOrigin ?? 'call'} />
        </div>
      )}

      {effectiveMode === 'transient' && transientArtifact !== null && (
        <div className="ss-probe-body">
          <StorageGrid
            key={`tra-${result.jobId}`}
            artifact={transientArtifact}
            declaringContracts={result.declaringContracts}
            ownerSuffixByContract={ownerSuffixByContract}
            runtime={transientRuntime}
            space="transient"
          />
        </div>
      )}

      {effectiveMode === 'trace' && trace !== null && artifact !== null && (
        <div className="ss-probe-trace" data-testid="trace-pane">
          {trace.encoded.truncatedStepCount > 0 && (
            <p role="note" data-testid="trace-truncated" className="ss-trace-truncated">
              Memory guard: showing the first {trace.encoded.stepCount.toLocaleString('en-US')}{' '}
              steps; {trace.encoded.truncatedStepCount.toLocaleString('en-US')} further steps
              executed but were not recorded.
            </p>
          )}
          <LiveStorageStrip
            trace={trace}
            resolutions={resolutions}
            artifact={artifact}
            cursor={boundedCursor}
            ownerClass={ownerClass}
            ownerChipText={ownerChipText}
          />
          <div role="tablist" aria-label="Trace detail" className="ss-probe-tabs">
            {tabButton('accesses', `Accesses · ${accessCount}`)}
            {tabButton('state', 'State')}
            {tabButton('events', `Events · ${eventCount}`)}
            {tabButton('forensics', 'Forensics')}
          </div>
          <div className="ss-probe-body">
            {tab === 'accesses' &&
              (trace.observations !== null && trace.observations.storage.length > 0 ? (
                <ObservationList
                  observations={trace.observations}
                  resolutions={resolutions}
                  cursor={boundedCursor}
                  onCursor={setCursor}
                />
              ) : (
                <p className="ss-trace-empty">this call touched no storage</p>
              ))}
            {tab === 'state' && machineState !== null && (
              <MachineStatePanes
                state={machineState}
                calldataHex={trace.calldataHex}
                returnDataHex={trace.returnDataHex}
                atEnd={boundedCursor === trace.encoded.stepCount - 1}
              />
            )}
            {tab === 'events' && (
              <>
                <EventsPanel logs={trace.logs} artifact={artifact} onJump={setCursor} />
                {trace.logs.length === 0 && (
                  <p className="ss-trace-empty">this call emitted no events</p>
                )}
              </>
            )}
            {tab === 'forensics' && (
              <ForensicsView
                outcome={outcome}
                onJump={setCursor}
                traceStepCount={trace.encoded.stepCount}
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
