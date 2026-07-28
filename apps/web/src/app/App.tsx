import { useEffect, useMemo, useRef, useState } from 'react';
import { type CompilationResult, type SemanticResolution } from '@slotscope/domain';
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
import { ExecutePane } from '../execute/ExecutePane';
import { RuntimeStorage } from '../storage/RuntimeStorage';
import { StorageGrid } from '../storage/StorageGrid';
import { InstrumentHeader } from './InstrumentHeader';
import { buildRelationIndex, innermostRangeAt } from './relationIndex';
import { resolveSelection } from './selectArtifact';
import './app.css';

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
  const [solveTimeMs, setSolveTimeMs] = useState<number | null>(null);
  const [tracePc, setTracePc] = useState<number | null>(null);
  const [traceResolutions, setTraceResolutions] = useState<readonly SemanticResolution[]>([]);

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
    const acceptedAt = performance.now();
    setSolveTimeMs(null);
    try {
      jobCounterRef.current += 1;
      const raw = await client.compile(source);
      performance.mark('ss:worker-done');
      const normalized = await normalize(`job-${jobCounterRef.current}`, source, raw);
      performance.mark('ss:normalize-done');
      setResult(normalized);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          performance.mark('ss:result-painted');
          setSolveTimeMs(performance.now() - acceptedAt);
        });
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

  // One contract, one hue — shared by the editor spine and the storage grid.
  const ownerSuffixByContract = useMemo(
    () =>
      new Map(
        (result?.contractSpans ?? []).map((span, index) => [
          span.name,
          ['a', 'b', 'c'][index % 3] ?? 'a',
        ]),
      ),
    [result],
  );

  const ownerSpans = useMemo(
    () =>
      (result?.contractSpans ?? []).map((span) => ({
        byteStart: span.byteStart,
        byteLength: span.byteLength,
        ownerSuffix: ownerSuffixByContract.get(span.name) ?? 'a',
      })),
    [result, ownerSuffixByContract],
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

  // The trace cursor (X7): call traces execute the selected artifact's
  // deployed code, so the cursor PC maps directly to a decoded instruction.
  const traceInstruction =
    tracePc !== null && selected !== null
      ? (selected.instructions.find((instruction) => instruction.pc === tracePc) ?? null)
      : null;

  // Pin takes precedence over hover; both are transient view state and never
  // mutate the compiled model.
  const editorHighlights: SourceHighlight[] = [];
  const relatedIndexes = new Set<number>();
  if (relationIndex !== null) {
    if (traceInstruction !== null) {
      const range = relationIndex.byInstruction.get(traceInstruction.index);
      if (range !== undefined) {
        editorHighlights.push({
          byteStart: range.byteStart,
          byteLength: range.byteLength,
          kind: 'hover',
        });
      }
    }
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
    <main data-effective-motion={effective}>
      <InstrumentHeader
        status={status}
        hasResult={result !== null}
        longVersion={longVersion}
        generations={generations}
        deployedBytes={
          selected !== null && selected.deployable ? selected.deployedByteLength : null
        }
        solveTimeMs={solveTimeMs}
        overrideReduce={overrideReduce}
        onOverrideReduce={setOverrideReduce}
        onCompile={() => void handleCompile()}
        onCancel={handleCancel}
        onRetry={handleRetry}
      />

      {errorText !== null && <p role="alert">{errorText}</p>}

      <div className="ss-workbench">
        <section aria-label="Source" className="ss-pane" data-pane="source">
          <div className="ss-pane-head">
            <span className="ss-pane-title">Source</span>
            <span className="ss-pane-meta">
              MAIN.SOL{result !== null ? ` · ${result.artifacts.length} UNITS` : ''}
            </span>
          </div>
          <SourceEditor
            value={source}
            onChange={setSource}
            diagnostics={result?.diagnostics ?? []}
            diagnosticsSource={result?.source.utf8 ?? null}
            highlights={editorHighlights}
            ownerSpans={ownerSpans}
            onCursorByteOffset={setCursorByte}
          />
        </section>

        {result !== null && (
          <>
            {/* Remount per compile: the panes "latch in" like a scope trigger
                (the one orchestrated moment; 0ms under reduced motion). */}
            <AssemblyPane
              key={`asm-${result.jobId}`}
              artifact={selected}
              unavailableReason="No deployable contract artifact exists for this compilation; assembly is unavailable."
              relatedIndexes={relatedIndexes}
              traceIndex={traceInstruction?.index ?? null}
              pinnedIndex={pinnedIndex}
              onHoverInstruction={setHoverIndex}
              onTogglePin={togglePin}
            />
            <StorageGrid
              key={`sto-${result.jobId}`}
              artifact={selected}
              declaringContracts={result.declaringContracts}
              ownerSuffixByContract={ownerSuffixByContract}
            />
            <RuntimeStorage resolutions={traceResolutions} />
          </>
        )}
      </div>

      {result !== null && (
        <div className="ss-lower">
          <section aria-label="Diagnostics" className="ss-pane">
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

          <section aria-label="Contracts" className="ss-pane">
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

          <ExecutePane
            artifact={selected}
            onTraceCursorPc={setTracePc}
            onResolutions={setTraceResolutions}
          />

          <section aria-label="Share" className="ss-pane">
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
        </div>
      )}

      <p aria-live="polite" data-testid="relation-announcement" className="visually-hidden-live">
        {announcement}
      </p>
    </main>
  );
}
