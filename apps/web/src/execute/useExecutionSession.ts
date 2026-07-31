import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ContractArtifact,
  EncodedTrace,
  LogObservation,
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
  type AbiError,
  type AbiFunction,
  type DecodedValue,
  type ExecutionClient,
  type ExecutionStatus,
  type RevertForensics,
} from '@slotscope/executor';
import ExecutionWorker from '@slotscope/executor/worker?worker';

export interface CallOutcome {
  forensics: RevertForensics | null;
  fnName: string;
  success: boolean;
  decoded: DecodedValue[];
  returnDataHex: string;
  gasUsed: bigint;
  stepCount: number;
  errorMessage: string | null;
}

export interface SessionCall {
  fn: string;
  args: string[];
}

export interface TraceBundle {
  encoded: EncodedTrace;
  calldataHex: string;
  returnDataHex: string;
  observations: TraceObservations | null;
  logs: readonly LogObservation[];
}

/** What produced the current trace — the constructor, or a later call. */
export type TraceOrigin = 'constructor' | 'call';

export function abiFunctions(artifact: ContractArtifact): AbiFunction[] {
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
 * The execution session, lifted out of the old Execute pane so the Variant B
 * layout can split its UI across the execute strip, the cockpit bar, and the
 * probe pane. Behavior is unchanged: worker lifecycle, deploy/call/abort,
 * Layer-3 resolution over the frozen observations, and restored-session
 * replay all work exactly as before.
 */
export function useExecutionSession({
  artifact,
  replay = null,
  onReplayDone,
  onTraceCursorPc,
  onResolutions,
  onSessionFacts,
  onCallCompleted,
}: {
  artifact: ContractArtifact | null;
  /** A restored session's call sequence to replay after deploy. */
  replay?: { calls: SessionCall[]; cursor: number | null } | null;
  onReplayDone?: () => void;
  /** PC of the trace cursor step (call traces run the deployed code of the
   *  selected artifact, so PCs align with its decoded instructions). */
  onTraceCursorPc?: (pc: number | null) => void;
  /** Semantic resolutions of the current trace (for the runtime storage group). */
  onResolutions?: (resolutions: readonly SemanticResolution[]) => void;
  /** Successful calls since deploy + trace cursor, for session sharing. */
  onSessionFacts?: (facts: { calls: SessionCall[]; cursor: number | null }) => void;
  /** Fired when a traced call finishes (probe pane auto-enters Trace mode). */
  onCallCompleted?: (success: boolean) => void;
}) {
  const clientRef = useRef<ExecutionClient | null>(null);
  const [status, setStatus] = useState<ExecutionStatus>('starting');
  const [address, setAddress] = useState<string | null>(null);
  const [deployedArtifactId, setDeployedArtifactId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [args, setArgs] = useState<Record<string, string>>({});
  const [trace, setTrace] = useState<TraceBundle | null>(null);
  const [traceOrigin, setTraceOrigin] = useState<TraceOrigin | null>(null);
  const [cursor, setCursor] = useState(0);
  const [callLog, setCallLog] = useState<SessionCall[]>([]);
  const [callCount, setCallCount] = useState(0);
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
      transientLayout: artifact.transientStorageLayout,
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
      setTraceOrigin(null);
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

  async function handleDeploy(): Promise<string | null> {
    const client = clientRef.current;
    if (client === null || artifact === null) return null;
    setErrorText(null);
    setOutcome(null);
    setProgress(0);
    // Cleared unconditionally: a redeploy whose constructor writes nothing
    // must not leave a previous deployment's trace lingering on screen.
    setTrace(null);
    setTraceOrigin(null);
    try {
      const result = await client.execute({
        mode: 'deploy',
        payloadHex: artifact.creationBytecodeHex,
        captureTrace: true,
      });
      if (result.success && result.createdAddressHex !== null) {
        setAddress(result.createdAddressHex);
        setDeployedArtifactId(artifact.id);
        setCallLog([]);
        setCallCount(0);
        // The constructor is an execution like any other: initializer
        // values only exist once it has run, and this is the ONLY honest
        // way to show them — never parsed from source, only measured.
        if (result.trace !== null && result.trace.stepCount > 0) {
          setTrace({
            encoded: result.trace,
            calldataHex: artifact.creationBytecodeHex,
            returnDataHex: result.returnDataHex,
            observations: result.observations,
            logs: result.logs ?? [],
          });
          setTraceOrigin('constructor');
          setCursor(result.trace.stepCount - 1);
        }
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
    setTraceOrigin(null);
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
        setTraceOrigin('call');
        setCursor(result.trace.stepCount - 1);
      }
      if (result.success) {
        setCallLog((log) => [...log, { fn: functionSignature(fn), args: values }]);
      }
      setCallCount((count) => count + 1);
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
      if (result.trace !== null && result.trace.stepCount > 0) {
        onCallCompleted?.(result.success);
      }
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
      setTraceOrigin(null);
      void replaced.catch(() => {});
    }
  }

  function handleRetry() {
    void clientRef.current?.retry();
  }

  return {
    status,
    progress,
    address,
    outcome,
    errorText,
    args,
    setArgs,
    trace,
    traceOrigin,
    cursor,
    setCursor,
    resolutions,
    callLog,
    callCount,
    handleDeploy,
    handleCall,
    handleAbort,
    handleRetry,
  };
}
