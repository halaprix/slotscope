import { useEffect, useMemo, useRef, useState } from 'react';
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
import {
  SessionDecodeError,
  buildSession,
  decodeSession,
  encodeSession,
  type SessionV1,
} from '@slotscope/session';
import { useEffectiveMotion } from '../accessibility/useEffectiveMotion';
import { AssemblyPane } from '../assembly/AssemblyPane';
import { SourceEditor, type SourceHighlight } from '../editor/SourceEditor';
import { StorageGrid } from '../storage/StorageGrid';
import { buildRelationIndex, innermostRangeAt } from './relationIndex';
import { resolveSelection } from './selectArtifact';
import './app.css';

const STATUS_TEXT: Record<CompilerStatus, string> = {
  uninitialized: 'Starting compiler…',
  starting: 'Starting compiler…',
  ready: 'Ready',
  compiling: 'Compiling…',
  replacing: 'Cancelling — verifying replacement worker…',
  failed: 'Compiler failed',
};

/** Reads `#s=` from the URL once; a bad payload is recoverable, never fatal. */
function readSessionFromUrl(): { session: SessionV1 | null; error: string | null } {
  const hash = window.location.hash;
  if (!hash.startsWith('#s=')) return { session: null, error: null };
  try {
    return { session: decodeSession(hash.slice(3)), error: null };
  } catch (error) {
    if (error instanceof SessionDecodeError) {
      return {
        session: null,
        error: `This share link could not be restored (${error.reason}: ${error.message}). Showing the bundled fixture instead.`,
      };
    }
    throw error;
  }
}

export function App() {
  const { effective, overrideReduce, setOverrideReduce } = useEffectiveMotion();
  const clientRef = useRef<CompilerClient | null>(null);
  const jobCounterRef = useRef(0);
  const initialSessionRef = useRef<ReturnType<typeof readSessionFromUrl> | null>(null);
  if (initialSessionRef.current === null) {
    initialSessionRef.current = readSessionFromUrl();
  }
  const pendingUiRef = useRef<SessionV1['uiState'] | null>(
    initialSessionRef.current.session?.uiState ?? null,
  );
  const autoCompileRef = useRef(initialSessionRef.current.session !== null);
  const [status, setStatus] = useState<CompilerStatus>('starting');
  const [longVersion, setLongVersion] = useState<string | null>(null);
  const [source, setSource] = useState<string>(
    initialSessionRef.current.session?.project.sources[0]?.content ?? fixtureSource,
  );
  const [result, setResult] = useState<CompilationResult | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(initialSessionRef.current.error);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [generations, setGenerations] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [pinnedIndex, setPinnedIndex] = useState<number | null>(null);
  const [cursorByte, setCursorByte] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    const client = createCompilerClient(() => new CompilerWorker());
    clientRef.current = client;
    const unsubscribe = client.onStatusChange((next) => {
      if (next === 'ready' && performance.getEntriesByName('ss:worker-ready').length === 0) {
        performance.mark('ss:worker-ready'); // cold-startup benchmark anchor
      }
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
    // stale panes, hover state, and pins are cleared before any new output
    // can render — a pin may never survive onto a model it does not describe.
    setResult(null);
    setErrorText(null);
    setPinnedIndex(null);
    setHoverIndex(null);
    setCursorByte(null);
    // Benchmark marks (plan rule 19): measured from the ACCEPTED Compile
    // action; previous marks are removed so each run stands alone.
    for (const name of [
      'ss:compile-accepted',
      'ss:worker-done',
      'ss:normalize-done',
      'ss:result-painted',
    ]) {
      performance.clearMarks(name);
    }
    performance.mark('ss:compile-accepted');
    try {
      jobCounterRef.current += 1;
      const raw = await client.compile(source);
      performance.mark('ss:worker-done');
      const normalized = await normalize(`job-${jobCounterRef.current}`, source, raw);
      performance.mark('ss:normalize-done');
      setResult(normalized);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => performance.mark('ss:result-painted'));
      });
      // A restored session's selection/pin apply only if their IDs still
      // resolve against the freshly compiled artifacts.
      const restored = pendingUiRef.current;
      pendingUiRef.current = null;
      let nextSelected = resolveSelection(normalized, selectedId);
      if (restored?.selectedContract != null) {
        const byFqn = normalized.artifacts.find(
          (artifact) => artifact.fullyQualifiedName === restored.selectedContract,
        );
        if (byFqn !== undefined) nextSelected = byFqn;
      }
      setSelectedId(nextSelected?.id ?? null);
      if (
        restored?.pin != null &&
        nextSelected !== null &&
        nextSelected.fullyQualifiedName === restored.pin.contract &&
        restored.pin.instructionIndex < nextSelected.instructions.length
      ) {
        setPinnedIndex(restored.pin.instructionIndex);
      }
      setAnnouncement('Compilation finished.');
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

  // A shared session recompiles automatically once the worker is ready.
  useEffect(() => {
    if (status === 'ready' && autoCompileRef.current) {
      autoCompileRef.current = false;
      void handleCompile();
    }
    // handleCompile is stable enough for this one-shot trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  function handleShare() {
    if (result === null) return;
    const session = buildSession({
      sourceUtf8: result.source.utf8,
      selectedContract: selected?.fullyQualifiedName ?? null,
      pin:
        pinnedIndex !== null && selected !== null
          ? { contract: selected.fullyQualifiedName, instructionIndex: pinnedIndex }
          : null,
    });
    const url = `${window.location.origin}${window.location.pathname}#s=${encodeSession(session)}`;
    setShareUrl(url);
    void navigator.clipboard?.writeText(url).catch(() => {
      // The visible URL field is the fallback when clipboard access is denied.
    });
  }

  const selected =
    result === null
      ? null
      : (result.artifacts.find((artifact) => artifact.id === selectedId) ?? null);

  const relationIndex = useMemo(
    () => (selected !== null && selected.deployable ? buildRelationIndex(selected) : null),
    [selected],
  );

  // Escape clears the pin from anywhere.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && pinnedIndex !== null) {
        setPinnedIndex(null);
        setAnnouncement('Pin cleared.');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pinnedIndex]);

  function togglePin(index: number) {
    if (relationIndex === null || selected === null) return;
    if (pinnedIndex === index) {
      setPinnedIndex(null);
      setAnnouncement('Pin cleared.');
      return;
    }
    setPinnedIndex(index);
    const range = relationIndex.byInstruction.get(index);
    const instruction = selected.instructions[index];
    if (range !== undefined && instruction !== undefined) {
      setAnnouncement(
        `Pinned ${instruction.opcode} at PC ${instruction.pc}: source bytes ${range.byteStart}–${
          range.byteStart + range.byteLength
        }, shared by ${range.instructionIndexes.length} instruction${
          range.instructionIndexes.length === 1 ? '' : 's'
        }.`,
      );
    } else if (instruction !== undefined) {
      setAnnouncement(
        `Pinned ${instruction.opcode} at PC ${instruction.pc}: no Solidity source range.`,
      );
    }
  }

  // Pin takes precedence over hover; both are transient view state and never
  // mutate the compiled model.
  const editorHighlights: SourceHighlight[] = [];
  const relatedIndexes = new Set<number>();
  if (relationIndex !== null) {
    if (cursorByte !== null) {
      const range = innermostRangeAt(relationIndex, cursorByte);
      if (range !== null) {
        for (const index of range.instructionIndexes) relatedIndexes.add(index);
      }
    }
    if (hoverIndex !== null) {
      const range = relationIndex.byInstruction.get(hoverIndex);
      if (range !== undefined) {
        editorHighlights.push({
          byteStart: range.byteStart,
          byteLength: range.byteLength,
          kind: 'hover',
        });
        for (const index of range.instructionIndexes) relatedIndexes.add(index);
      }
    }
    if (pinnedIndex !== null) {
      const range = relationIndex.byInstruction.get(pinnedIndex);
      if (range !== undefined) {
        editorHighlights.push({
          byteStart: range.byteStart,
          byteLength: range.byteLength,
          kind: 'pin',
        });
      }
    }
  }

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
          highlights={editorHighlights}
          onCursorByteOffset={setCursorByte}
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
                  onChange={(event) => {
                    setSelectedId(event.target.value || null);
                    setPinnedIndex(null);
                    setHoverIndex(null);
                  }}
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
            relatedIndexes={relatedIndexes}
            pinnedIndex={pinnedIndex}
            onHoverInstruction={setHoverIndex}
            onTogglePin={togglePin}
          />

          <StorageGrid artifact={selected} declaringContracts={result.declaringContracts} />

          <section aria-label="Share">
            <h2>Share</h2>
            <button type="button" onClick={handleShare}>
              Copy share link
            </button>
            {shareUrl !== null && (
              <input
                readOnly
                value={shareUrl}
                aria-label="Share URL"
                data-testid="share-url"
                size={80}
              />
            )}
          </section>
        </>
      )}

      <p aria-live="polite" data-testid="relation-announcement" className="visually-hidden-live">
        {announcement}
      </p>
    </main>
  );
}
