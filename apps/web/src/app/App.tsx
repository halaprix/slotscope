import { useEffect, useRef, useState } from 'react';
import { EXECUTION_ENVIRONMENT, type CompilationResult } from '@slotscope/domain';
import {
  CompileError,
  NormalizationError,
  createCompilerClient,
  normalize,
  type CompilerClient,
  type CompilerStatus,
} from '@slotscope/compiler';
import CompilerWorker from '@slotscope/compiler/worker?worker';
import fixtureSource from '@slotscope/fixtures/contracts/PackedInheritance.sol?raw';
import { useEffectiveMotion } from '../accessibility/useEffectiveMotion';
import { AssemblyPane } from '../assembly/AssemblyPane';
import { SourceEditor } from '../editor/SourceEditor';
import { resolveSelection } from './selectArtifact';

const STATUS_TEXT: Record<CompilerStatus, string> = {
  uninitialized: 'Starting compiler…',
  starting: 'Starting compiler…',
  ready: 'Ready',
  compiling: 'Compiling…',
  replacing: 'Cancelling — verifying replacement worker…',
  failed: 'Compiler failed',
};

export function App() {
  const { effective, overrideReduce, setOverrideReduce } = useEffectiveMotion();
  const clientRef = useRef<CompilerClient | null>(null);
  const jobCounterRef = useRef(0);
  const [status, setStatus] = useState<CompilerStatus>('starting');
  const [longVersion, setLongVersion] = useState<string | null>(null);
  const [source, setSource] = useState<string>(fixtureSource);
  const [result, setResult] = useState<CompilationResult | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [generations, setGenerations] = useState(0);

  useEffect(() => {
    const client = createCompilerClient(() => new CompilerWorker());
    clientRef.current = client;
    const unsubscribe = client.onStatusChange((next) => {
      setStatus(next);
      setGenerations(client.workersCreated);
      if (client.longVersion !== null) setLongVersion(client.longVersion);
    });
    client.start().catch((error: unknown) => setErrorText(String(error)));
    return () => {
      unsubscribe();
      client.dispose();
      clientRef.current = null;
    };
  }, []);

  async function handleCompile() {
    const client = clientRef.current;
    if (client === null) return;
    // An accepted compile atomically invalidates the previous explanation:
    // stale panes are cleared before any new output can render.
    setResult(null);
    setErrorText(null);
    try {
      jobCounterRef.current += 1;
      const raw = await client.compile(source);
      const normalized = await normalize(`job-${jobCounterRef.current}`, source, raw);
      setResult(normalized);
      setSelectedId(resolveSelection(normalized, selectedId)?.id ?? null);
    } catch (error) {
      if (
        error instanceof CompileError &&
        (error.code === 'superseded' || error.code === 'cancelled')
      ) {
        return;
      }
      if (error instanceof NormalizationError) {
        setErrorText(`Compiler output failed normalization — ${error.message}`);
        return;
      }
      setErrorText(String(error));
    }
  }

  function handleCancel() {
    clientRef.current?.cancel()?.catch(() => {
      // Replacement failure is surfaced through status + alert already.
    });
  }

  function handleRetry() {
    setErrorText(null);
    clientRef.current?.retry().catch((error: unknown) => setErrorText(String(error)));
  }

  const selected =
    result === null
      ? null
      : (result.artifacts.find((artifact) => artifact.id === selectedId) ?? null);

  return (
    <main>
      <h1>SlotScope</h1>
      <p>
        solc {EXECUTION_ENVIRONMENT.solcLongVersion} · {EXECUTION_ENVIRONMENT.evmVersion} ·
        optimizer off · via-IR off · one file (Main.sol)
      </p>

      <label data-effective-motion={effective}>
        <input
          type="checkbox"
          checked={overrideReduce}
          onChange={(event) => setOverrideReduce(event.target.checked)}
        />{' '}
        Reduce motion
      </label>

      <section aria-label="Source">
        <h2 id="source-heading">Main.sol</h2>
        <SourceEditor
          value={source}
          onChange={setSource}
          diagnostics={result?.diagnostics ?? []}
          diagnosticsSource={result?.source.utf8 ?? null}
        />
        <div>
          <button type="button" onClick={handleCompile} disabled={status !== 'ready'}>
            Compile
          </button>
          {status === 'compiling' && (
            <button type="button" onClick={handleCancel}>
              Cancel
            </button>
          )}
          {status === 'failed' && (
            <button type="button" onClick={handleRetry}>
              Retry
            </button>
          )}
          <p role="status" data-status={status} data-generations={generations}>
            {STATUS_TEXT[status]}
            {longVersion !== null ? ` — worker solc ${longVersion}` : ''}
          </p>
        </div>
      </section>

      {errorText !== null && <p role="alert">{errorText}</p>}

      {result !== null && (
        <>
          <section aria-label="Diagnostics">
            <h2>Diagnostics</h2>
            {result.diagnostics.length === 0 ? (
              <p>No diagnostics.</p>
            ) : (
              <ol>
                {result.diagnostics.map((diagnostic, index) => (
                  <li key={index}>
                    {diagnostic.severity} {diagnostic.code ?? ''}: {diagnostic.message}
                    {diagnostic.location !== null &&
                      ` (bytes ${diagnostic.location.byteStart}–${
                        diagnostic.location.byteStart + diagnostic.location.byteLength
                      })`}
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section aria-label="Contracts">
            <h2>Contracts</h2>
            {result.artifacts.length === 0 ? (
              <p>No contract artifacts.</p>
            ) : (
              <label>
                Contract{' '}
                <select
                  value={selectedId ?? ''}
                  onChange={(event) => setSelectedId(event.target.value || null)}
                >
                  {result.artifacts.map((artifact) => (
                    <option key={artifact.id} value={artifact.id}>
                      {artifact.fullyQualifiedName}
                      {artifact.deployable ? '' : ' (not deployable)'}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </section>

          <AssemblyPane
            artifact={selected}
            unavailableReason="No deployable contract artifact exists for this compilation; assembly is unavailable."
          />
        </>
      )}
    </main>
  );
}
