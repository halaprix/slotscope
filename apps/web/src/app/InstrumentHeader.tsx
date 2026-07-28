import {
  EXECUTION_ENVIRONMENT,
  type CompileSettings,
  type EnvironmentDescriptor,
} from '@slotscope/domain';
import type { CompilerStatus } from '@slotscope/compiler';

export interface InstrumentHeaderProps {
  status: CompilerStatus;
  settings: CompileSettings;
  onSettings: (settings: CompileSettings) => void;
  /** Environment of the LATCHED result (what actually compiled), if any. */
  resultEnvironment: EnvironmentDescriptor | null;
  hasResult: boolean;
  longVersion: string | null;
  generations: number;
  deployedBytes: number | null;
  solveTimeMs: number | null;
  overrideReduce: boolean;
  onOverrideReduce: (value: boolean) => void;
  onCompile: () => void;
  onCancel: () => void;
  onRetry: () => void;
}

function chipLabel(status: CompilerStatus, hasResult: boolean): string {
  switch (status) {
    case 'ready':
      return hasResult ? 'LATCHED' : 'READY';
    case 'compiling':
      return 'COMPILING';
    case 'replacing':
      return 'CANCELLING';
    case 'failed':
      return 'FAILED';
    default:
      return 'STARTING';
  }
}

/**
 * The instrument face. The one rule applies here hardest: every control is
 * graphite — amber appears only on the brand trace and the status dot
 * (a measured fact: the worker is live).
 */
export function InstrumentHeader({
  status,
  hasResult,
  settings,
  onSettings,
  resultEnvironment,
  longVersion,
  generations,
  deployedBytes,
  solveTimeMs,
  overrideReduce,
  onOverrideReduce,
  onCompile,
  onCancel,
  onRetry,
}: InstrumentHeaderProps) {
  const label = chipLabel(status, hasResult);
  const lit = status === 'ready';
  return (
    <header className="ss-header">
      <div className="ss-brand-block">
        <div className="ss-lens" aria-hidden="true">
          <div className="ss-lens-ring" />
          <div className="ss-lens-trace" />
        </div>
        <div>
          <h1 className="ss-brand">SLOTSCOPE</h1>
          <p className="ss-eyebrow">EVM-1 · STORAGE &amp; BYTECODE PROBE</p>
        </div>
      </div>

      <dl className="ss-meta">
        <div>
          <dt>Compiler</dt>
          <dd>solc {EXECUTION_ENVIRONMENT.solcLongVersion.split('+')[0]}+8a079791</dd>
        </div>
        <div>
          <dt>Target</dt>
          <dd>
            {EXECUTION_ENVIRONMENT.evmVersion} ·{' '}
            {resultEnvironment === null
              ? 'not compiled yet'
              : `optimizer ${
                  resultEnvironment.optimizerEnabled
                    ? `on (${resultEnvironment.optimizerRuns} runs)`
                    : 'off'
                } · via-IR ${resultEnvironment.viaIR ? 'on' : 'off'}`}
          </dd>
        </div>
        <div>
          <dt>Bytecode</dt>
          <dd>
            {deployedBytes !== null ? `${deployedBytes.toLocaleString('en-US')} B deployed` : '—'}
          </dd>
        </div>
        <div>
          <dt>Solve time</dt>
          <dd>{solveTimeMs !== null ? `${Math.round(solveTimeMs)} ms` : '—'}</dd>
        </div>
      </dl>

      <div className="ss-header-controls">
        <fieldset className="ss-settings" data-testid="compile-settings">
          <legend className="visually-hidden">Compiler settings</legend>
          <label className="ss-settings-toggle">
            <input
              type="checkbox"
              checked={settings.optimizerEnabled}
              onChange={(event) =>
                onSettings({ ...settings, optimizerEnabled: event.target.checked })
              }
            />{' '}
            Optimizer
          </label>
          {settings.optimizerEnabled && (
            <label className="ss-settings-runs">
              runs{' '}
              <input
                type="number"
                min={1}
                max={10_000_000}
                value={settings.optimizerRuns}
                aria-label="Optimizer runs"
                onChange={(event) => {
                  const runs = Number(event.target.value);
                  if (Number.isInteger(runs) && runs >= 1 && runs <= 10_000_000) {
                    onSettings({ ...settings, optimizerRuns: runs });
                  }
                }}
              />
            </label>
          )}
          <label className="ss-settings-toggle">
            <input
              type="checkbox"
              checked={settings.viaIR}
              onChange={(event) => onSettings({ ...settings, viaIR: event.target.checked })}
            />{' '}
            via-IR
          </label>
        </fieldset>
        <label className="ss-motion-toggle">
          <input
            type="checkbox"
            checked={overrideReduce}
            onChange={(event) => onOverrideReduce(event.target.checked)}
          />{' '}
          Reduce motion
        </label>
        <div
          role="status"
          data-status={status}
          data-generations={generations}
          className="ss-chip-wrap"
        >
          <span className={`ss-status-chip${lit ? ' is-lit' : ''}`}>
            <span className="ss-status-dot" aria-hidden="true" />
            {label}
          </span>
          <span className="visually-hidden-live">
            {longVersion !== null ? ` worker solc ${longVersion}` : ''}
          </span>
        </div>
        <button type="button" onClick={onCompile} disabled={status !== 'ready'}>
          Compile
        </button>
        {status === 'compiling' && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
        {status === 'failed' && (
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        )}
      </div>
    </header>
  );
}
