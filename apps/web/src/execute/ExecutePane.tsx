import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  LogObservation,
  ContractArtifact,
  EncodedTrace,
  SemanticResolution,
  TraceObservations,
} from '@slotscope/domain';
import { resolveAccesses } from '@slotscope/semantics';
import {
  ExecutionError,
  analyzeRevert,
  createExecutionClient,
  decodeOutputs,
  encodeCall,
  functionSignature,
  isSupportedStaticType,
  type AbiFunction,
  type DecodedValue,
  type ExecutionClient,
  type AbiError,
  type ExecutionStatus,
  type RevertForensics,
} from '@slotscope/executor';
import ExecutionWorker from '@slotscope/executor/worker?worker';
import { EventsPanel } from './EventsPanel';
import { TracePane } from '../trace/TracePane';

const STATUS_TEXT: Record<ExecutionStatus, string> = {
  uninitialized: 'Starting executor…',
  starting: 'Starting executor…',
  ready: 'Ready',
  executing: 'Executing…',
  replacing: 'Aborting — replacing executor…',
  failed: 'Executor failed',
};

interface CallOutcome {
  forensics: RevertForensics | null;
  fnName: string;
  success: boolean;
  decoded: DecodedValue[];
  returnDataHex: string;
  gasUsed: bigint;
  stepCount: number;
  errorMessage: string | null;
}

function abiFunctions(artifact: ContractArtifact): AbiFunction[] {
  return artifact.abi
    .filter((item) => item.type === 'function')
    .map((item) => ({
      type: 'function' as const,
      name: item.name ?? '',
      inputs: (item.inputs ?? []).map((input) => ({ name: input.name, type: input.type })),
      outputs: (item.outputs ?? []).map((output) => ({ name: output.name, type: output.type })),
      stateMutability: item.stateMutability ?? 'nonpayable',
    }));
}

/**
 * Local deployment + ABI call forms (X4). Executions run in the execution
 * worker; aborting replaces the worker generation, which by design drops the
 * deployed state — the pane says so and offers redeploy.
 */
export interface SessionCall {
  fn: string;
  args: string[];
}

export function ExecutePane({
  artifact,
  onTraceCursorPc,
  onResolutions,
  onSessionFacts,
  replay = null,
  onReplayDone,
}: {
  artifact: ContractArtifact | null;
  /** PC of the trace cursor step (call traces run the deployed code of the
   *  selected artifact, so PCs align with its decoded instructions). */
  onTraceCursorPc?: (pc: number | null) => void;
  /** Semantic resolutions of the current trace (for the runtime storage group). */
  onResolutions?: (resolutions: readonly SemanticResolution[]) => void;
  /** Successful calls since deploy + trace cursor, for session sharing. */
  onSessionFacts?: (facts: { calls: SessionCall[]; cursor: number | null }) => void;
  /** A restored session's call sequence to replay after deploy. */
  replay?: { calls: SessionCall[]; cursor: number | null } | null;
  onReplayDone?: () => void;
}) {
  const clientRef = useRef<ExecutionClient | null>(null);
  const [status, setStatus] = useState<ExecutionStatus>('starting');
  const [address, setAddress] = useState<string | null>(null);
  const [deployedArtifactId, setDeployedArtifactId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [args, setArgs] = useState<Record<string, string>>({});
  const [trace, setTrace] = useState<{
    encoded: EncodedTrace;
    calldataHex: string;
    returnDataHex: string;
    observations: TraceObservations | null;
    logs: readonly LogObservation[];
  } | null>(null);
  const [cursor, setCursor] = useState(0);
  const [callLog, setCallLog] = useState<SessionCall[]>([]);
  const replayRunningRef = useRef(false);

  // Layer 3: pure naming over the frozen trace observations. Only outer-
  // frame steps resolve against the selected artifact's layout — nested
  // frames touch other contracts' storage and stay honestly unresolved.
  const resolutions = useMemo(() => {
    if (trace === null || trace.observations === null || artifact === null) return [];
    const outerSteps = new Set(
      trace.encoded.steps.filter((step) => step.depth === 0).map((step) => step.stepIndex),
    );
    return resolveAccesses(trace.observations, artifact.storageLayout, {
      resolvableSteps: outerSteps,
    });
  }, [trace, artifact]);

  useEffect(() => {
    onResolutions?.(resolutions);
    return () => onResolutions?.([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolutions]);

  useEffect(() => {
    onTraceCursorPc?.(trace !== null ? (trace.encoded.steps[cursor]?.pc ?? null) : null);
    return () => onTraceCursorPc?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trace, cursor]);

  useEffect(() => {
    const client = createExecutionClient(() => new ExecutionWorker());
    clientRef.current = client;
    const unsubscribe = client.onStatusChange(setStatus);
    client.onProgress = setProgress;
    client.start().catch((error: unknown) => setErrorText(String(error)));
    return () => {
      unsubscribe();
      client.dispose();
      clientRef.current = null;
    };
  }, []);

  // A different artifact (or a recompile) invalidates the deployment.
  useEffect(() => {
    if (artifact?.id !== deployedArtifactId) {
      setAddress(null);
      setDeployedArtifactId(null);
      setOutcome(null);
      setTrace(null);
      clientRef.current?.reset();
    }
  }, [artifact?.id, deployedArtifactId]);

  useEffect(() => {
    onSessionFacts?.({ calls: callLog, cursor: trace !== null ? cursor : null });
    // Report only when the facts themselves change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callLog, cursor, trace]);

  // Restored-session replay: deploy, re-run the recorded calls in order,
  // then land the cursor. Deterministic by construction (same bytecode,
  // fresh executor, same inputs); any failure stops the replay honestly.
  useEffect(() => {
    if (replay === null || artifact === null || !artifact.deployable || status !== 'ready') return;
    if (replayRunningRef.current) return;
    replayRunningRef.current = true;
    void (async () => {
      try {
        const deployedAddress = await handleDeploy();
        if (deployedAddress === null) return;
        const fns = abiFunctions(artifact);
        for (const call of replay.calls) {
          const fn = fns.find((candidate) => functionSignature(candidate) === call.fn);
          if (fn === undefined) {
            setErrorText(`Restored call ${call.fn} does not exist on this contract.`);
            break;
          }
          fn.inputs.forEach((_, i) => {
            setArgs((prev) => ({ ...prev, [`${fn.name}:${i}`]: call.args[i] ?? '' }));
          });
          // Any failure stops the replay honestly — later calls would run
          // against state the shared session never produced.
          const succeeded = await handleCall(fn, call.args, deployedAddress);
          if (!succeeded) break;
        }
        if (replay.cursor !== null) setCursor(replay.cursor);
      } finally {
        replayRunningRef.current = false;
        onReplayDone?.();
      }
    })();
    // One-shot per restored session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replay, artifact, status]);

  if (artifact === null || !artifact.deployable) {
    return (
      <section aria-label="Execute" className="ss-pane">
        <h2>Execute</h2>
        <p>Select a deployable contract to run it locally.</p>
      </section>
    );
  }

  async function handleDeploy(): Promise<string | null> {
    const client = clientRef.current;
    if (client === null || artifact === null) return null;
    setErrorText(null);
    setOutcome(null);
    setProgress(0);
    try {
      const result = await client.execute({
        mode: 'deploy',
        payloadHex: artifact.creationBytecodeHex,
      });
      if (result.success && result.createdAddressHex !== null) {
        setAddress(result.createdAddressHex);
        setDeployedArtifactId(artifact.id);
        setCallLog([]);
        return result.createdAddressHex;
      }
      setErrorText(`Deployment reverted: ${result.errorMessage ?? 'unknown error'}`);
    } catch (error) {
      if (error instanceof ExecutionError && error.code === 'cancelled') return null;
      setErrorText(String(error));
    }
    return null;
  }

  async function handleCall(
    fn: AbiFunction,
    explicitValues?: string[],
    toAddress?: string,
  ): Promise<boolean> {
    const client = clientRef.current;
    // State updates land after this closure was created (replay): the
    // caller passes the fresh address explicitly in that path.
    const target = toAddress ?? address;
    if (client === null || target === null || artifact === null) return false;
    setErrorText(null);
    setProgress(0);
    setTrace(null);
    try {
      const values = explicitValues ?? fn.inputs.map((input, i) => args[`${fn.name}:${i}`] ?? '');
      const dataHex = encodeCall(fn, values);
      const result = await client.execute({
        mode: 'call',
        toHex: target,
        payloadHex: dataHex,
        captureTrace: true,
      });
      if (result.trace !== null && result.trace.stepCount > 0) {
        setTrace({
          encoded: result.trace,
          calldataHex: dataHex,
          returnDataHex: result.returnDataHex,
          observations: result.observations,
          logs: result.logs ?? [],
        });
        setCursor(result.trace.stepCount - 1);
      }
      if (result.success) {
        setCallLog((log) => [...log, { fn: functionSignature(fn), args: values }]);
      }
      setOutcome({
        fnName: fn.name,
        success: result.success,
        forensics: result.success
          ? null
          : analyzeRevert(
              result.steps,
              result.returnDataHex,
              result.errorMessage,
              artifact.abi.filter((item) => item.type === 'error') as unknown as AbiError[],
            ),
        decoded: result.success ? decodeOutputs(fn, result.returnDataHex) : [],
        returnDataHex: result.returnDataHex,
        gasUsed: result.gasUsed,
        stepCount: result.steps.length,
        errorMessage: result.errorMessage,
      });
      return result.success;
    } catch (error) {
      if (error instanceof ExecutionError && error.code === 'cancelled') return false;
      setErrorText(String(error));
    }
    return false;
  }

  function handleAbort() {
    const replaced = clientRef.current?.cancel();
    if (replaced !== null && replaced !== undefined) {
      // Termination drops all executor state, deployment included.
      setAddress(null);
      setDeployedArtifactId(null);
      setOutcome(null);
      setTrace(null);
      void replaced.catch(() => {});
    }
  }

  const functions = abiFunctions(artifact);

  return (
    <section aria-label="Execute" className="ss-pane">
      <h2>Execute</h2>
      <div className="ss-exec-controls">
        <button type="button" onClick={() => void handleDeploy()} disabled={status !== 'ready'}>
          Deploy locally
        </button>
        {status === 'executing' && (
          <button type="button" onClick={handleAbort}>
            Abort execution
          </button>
        )}
        {status === 'failed' && (
          <button type="button" onClick={() => void clientRef.current?.retry()}>
            Retry executor
          </button>
        )}
        <span aria-live="polite" data-exec-status={status} className="ss-exec-status">
          {STATUS_TEXT[status]}
          {status === 'executing' && progress > 0
            ? ` — ${progress.toLocaleString('en-US')} steps`
            : ''}
        </span>
      </div>

      {address !== null && (
        <p className="ss-exec-address">
          Deployed at <code data-testid="deployed-address">0x{address}</code>
          <small> (local worker state — Abort or recompile resets it)</small>
        </p>
      )}

      {errorText !== null && <p role="alert">{errorText}</p>}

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
                      size={18}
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
                      onClick={() => void handleCall(fn)}
                      disabled={status !== 'ready'}
                    >
                      Call
                    </button>
                  ) : (
                    <small>{`type ${unsupported.type} not callable in v0.2`}</small>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {trace !== null && (
        <>
          <TracePane
            trace={trace.encoded}
            calldataHex={trace.calldataHex}
            returnDataHex={trace.returnDataHex}
            observations={trace.observations}
            resolutions={resolutions}
            cursor={cursor}
            onCursor={setCursor}
          />
          <EventsPanel logs={trace.logs} artifact={artifact} onJump={setCursor} />
        </>
      )}

      {outcome !== null && (
        <div data-testid="execution-outcome" className="ss-exec-outcome">
          <p>
            <code>{outcome.fnName}</code> {outcome.success ? 'succeeded' : 'reverted'} ·{' '}
            {outcome.gasUsed.toLocaleString('en-US')} gas ·{' '}
            {outcome.stepCount.toLocaleString('en-US')} steps
          </p>
          {outcome.success ? (
            outcome.decoded.length > 0 ? (
              <ul>
                {outcome.decoded.map((value, index) => (
                  <li key={index}>
                    <code>
                      {value.type}: <span className="ss-measured">{value.display}</span>
                    </code>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No return data.</p>
            )
          ) : (
            <div data-testid="revert-forensics" className="ss-revert">
              <p role="alert">{outcome.errorMessage}</p>
              {outcome.forensics !== null && (
                <>
                  <p className="ss-revert-decoded">
                    {outcome.forensics.kind === 'error-string' && (
                      <>
                        revert reason:{' '}
                        <span className="ss-measured">&quot;{outcome.forensics.decoded}&quot;</span>
                      </>
                    )}
                    {outcome.forensics.kind === 'panic' && (
                      <span className="ss-measured">{outcome.forensics.decoded}</span>
                    )}
                    {outcome.forensics.kind === 'custom-error' && (
                      <>
                        <span className="ss-measured">{outcome.forensics.decoded}</span>
                        {outcome.forensics.decoded?.startsWith('unknown') === true &&
                          ' — not declared in this ABI; raw data below'}
                      </>
                    )}
                    {outcome.forensics.kind === 'empty' && 'revert() with no returndata'}
                    {outcome.forensics.kind === 'halt' &&
                      `halted without REVERT: ${outcome.forensics.decoded ?? 'unknown cause'}`}
                    {outcome.forensics.kind === 'raw' && 'unparseable returndata (raw below)'}
                  </p>
                  {(outcome.forensics.kind === 'custom-error' ||
                    outcome.forensics.kind === 'raw') && (
                    <code className="ss-trace-data">0x{outcome.forensics.returnDataHex}</code>
                  )}
                  {outcome.forensics.step !== null && (
                    <p className="ss-revert-origin">
                      at step #{outcome.forensics.step.stepIndex} ·{' '}
                      <span className="ss-measured">{outcome.forensics.step.opcode}</span> · pc 0x
                      {outcome.forensics.step.pc.toString(16).padStart(4, '0')} · frame depth{' '}
                      {outcome.forensics.step.depth}
                      {trace !== null &&
                        outcome.forensics.step.stepIndex < trace.encoded.stepCount && (
                          <>
                            {' '}
                            <button
                              type="button"
                              data-testid="jump-to-revert"
                              onClick={() => setCursor(outcome.forensics!.step!.stepIndex)}
                            >
                              Jump to reverting step
                            </button>
                          </>
                        )}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
