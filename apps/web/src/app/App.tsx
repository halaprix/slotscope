import { useEffect, useRef, useState } from 'react';
import { EXECUTION_ENVIRONMENT } from '@slotscope/domain';
import {
  CompileError,
  createCompilerClient,
  type CompilerClient,
  type CompilerStatus,
  type SolcOutput,
} from '@slotscope/compiler';
import CompilerWorker from '@slotscope/compiler/worker?worker';
import fixtureSource from '@slotscope/fixtures/contracts/PackedInheritance.sol?raw';
import { useEffectiveMotion } from '../accessibility/useEffectiveMotion';

const STATUS_TEXT: Record<CompilerStatus, string> = {
  uninitialized: 'Starting compiler…',
  starting: 'Starting compiler…',
  ready: 'Ready',
  compiling: 'Compiling…',
  replacing: 'Cancelling — verifying replacement worker…',
  failed: 'Compiler failed',
};

interface ArtifactSummary {
  fullyQualifiedName: string;
  deployable: boolean;
  deployedByteLength: number;
}

function summarizeArtifacts(output: SolcOutput): ArtifactSummary[] {
  const summaries: ArtifactSummary[] = [];
  for (const [filePath, contracts] of Object.entries(output.contracts ?? {})) {
    for (const [contractName, artifact] of Object.entries(contracts)) {
      const objectHex = artifact.evm?.deployedBytecode?.object ?? '';
      summaries.push({
        fullyQualifiedName: `${filePath}:${contractName}`,
        deployable: objectHex.length > 0,
        deployedByteLength: objectHex.length / 2,
      });
    }
  }
  return summaries;
}

export function App() {
  const { effective, overrideReduce, setOverrideReduce } = useEffectiveMotion();
  const clientRef = useRef<CompilerClient | null>(null);
  const [status, setStatus] = useState<CompilerStatus>('starting');
  const [longVersion, setLongVersion] = useState<string | null>(null);
  const [source, setSource] = useState<string>(fixtureSource);
  const [output, setOutput] = useState<SolcOutput | null>(null);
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
    client.start().catch((error: unknown) => {
      setErrorText(String(error));
    });
    return () => {
      unsubscribe();
      client.dispose();
      clientRef.current = null;
    };
  }, []);

  async function handleCompile() {
    const client = clientRef.current;
    if (client === null) return;
    setOutput(null);
    setErrorText(null);
    try {
      const result = await client.compile(source);
      setOutput(result);
    } catch (error) {
      if (
        error instanceof CompileError &&
        (error.code === 'superseded' || error.code === 'cancelled')
      ) {
        return; // cancellation/supersession owns the UI state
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

  const diagnostics = output?.errors ?? [];
  const artifacts = output === null ? [] : summarizeArtifacts(output);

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
        <label htmlFor="source">Main.sol</label>
        <textarea
          id="source"
          value={source}
          onChange={(event) => setSource(event.target.value)}
          rows={16}
          cols={100}
          spellCheck={false}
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

      {output !== null && (
        <>
          <section aria-label="Diagnostics">
            <h2>Diagnostics</h2>
            {diagnostics.length === 0 ? (
              <p>No diagnostics.</p>
            ) : (
              <ol>
                {diagnostics.map((diagnostic, index) => (
                  <li key={index}>
                    {diagnostic.severity} {diagnostic.errorCode ?? ''}: {diagnostic.message}
                  </li>
                ))}
              </ol>
            )}
          </section>
          <section aria-label="Contracts">
            <h2>Contracts</h2>
            {artifacts.length === 0 ? (
              <p>No contract artifacts.</p>
            ) : (
              <ul>
                {artifacts.map((artifact) => (
                  <li key={artifact.fullyQualifiedName}>
                    {artifact.fullyQualifiedName} —{' '}
                    {artifact.deployable
                      ? `${artifact.deployedByteLength} deployed bytes`
                      : 'not deployable'}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
