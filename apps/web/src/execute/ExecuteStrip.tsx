import type { ContractArtifact } from '@slotscope/domain';
import { isSupportedStaticType, type ExecutionStatus } from '@slotscope/executor';
import { abiFunctions, type useExecutionSession } from './useExecutionSession';

const STATUS_TEXT: Record<ExecutionStatus, string> = {
  uninitialized: 'Starting executor…',
  starting: 'Starting executor…',
  ready: 'Ready',
  executing: 'Executing…',
  replacing: 'Aborting — replacing executor…',
  failed: 'Executor failed',
};

/**
 * The slim execute strip (Variant B): deployed-address chip, deploy/abort
 * controls, and one compact form per ABI function. Trace, outcome, and
 * forensics live in the cockpit bar and the probe pane.
 */
export function ExecuteStrip({
  artifact,
  session,
}: {
  artifact: ContractArtifact | null;
  session: ReturnType<typeof useExecutionSession>;
}) {
  const { status, progress, address, errorText, args, setArgs } = session;

  if (artifact === null || !artifact.deployable) {
    return (
      <section aria-label="Execute" className="ss-exec-strip">
        <span className="ss-strip-label">EXECUTE</span>
        <p className="ss-exec-hint">Select a deployable contract to run it locally.</p>
      </section>
    );
  }

  const functions = abiFunctions(artifact);

  return (
    <section aria-label="Execute" className="ss-exec-strip">
      <span className="ss-strip-label">EXECUTE</span>
      {address !== null && (
        <span className="ss-exec-address-chip">
          {artifact.contractName} @ <code data-testid="deployed-address">0x{address}</code> · local
          · cancun
        </span>
      )}
      <button
        type="button"
        onClick={() => void session.handleDeploy()}
        disabled={status !== 'ready'}
      >
        {address === null ? 'Deploy locally' : 'Redeploy'}
      </button>
      {status === 'executing' && (
        <button type="button" onClick={session.handleAbort}>
          Abort execution
        </button>
      )}
      {status === 'failed' && (
        <button type="button" onClick={session.handleRetry}>
          Retry executor
        </button>
      )}
      <span aria-live="polite" data-exec-status={status} className="ss-exec-status">
        {STATUS_TEXT[status]}
        {status === 'executing' && progress > 0
          ? ` — ${progress.toLocaleString('en-US')} steps`
          : ''}
      </span>
      {errorText !== null && (
        <p role="alert" className="ss-exec-error">
          {errorText}
        </p>
      )}

      {address !== null && functions.length > 0 && (
        <ul className="ss-exec-functions">
          {functions.map((fn) => {
            const unsupported = fn.inputs.find((input) => !isSupportedStaticType(input.type));
            return (
              <li key={fn.name + fn.inputs.map((i) => i.type).join(',')}>
                <div className="ss-exec-fn">
                  <code>
                    {fn.name}({fn.inputs.map((input) => input.type).join(', ')})
                  </code>
                  {fn.inputs.map((input, index) => (
                    <input
                      key={index}
                      aria-label={`${fn.name} argument ${input.name || index} (${input.type})`}
                      placeholder={`${input.name || 'arg' + index}: ${input.type}`}
                      size={14}
                      disabled={unsupported !== undefined}
                      value={args[`${fn.name}:${index}`] ?? ''}
                      onChange={(event) =>
                        setArgs((previous) => ({
                          ...previous,
                          [`${fn.name}:${index}`]: event.target.value,
                        }))
                      }
                    />
                  ))}
                  {unsupported === undefined ? (
                    <button
                      type="button"
                      onClick={() => void session.handleCall(fn)}
                      disabled={status !== 'ready'}
                    >
                      Call
                    </button>
                  ) : (
                    <small>{`disabled — type ${unsupported.type} not callable in v0.2`}</small>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
