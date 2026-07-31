import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_COMPILE_SETTINGS,
  type CompilationResult,
  type CompileSettings,
} from '@slotscope/domain';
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
  MAX_DECODED_BYTES,
  SessionDecodeError,
  URL_BUDGET_CHARS,
  buildSession,
  decodeSession,
  encodeSession,
  parseSessionFile,
  serializeSessionFile,
  type SessionV2,
} from '@slotscope/session';
import { useEffectiveMotion } from '../accessibility/useEffectiveMotion';
import { AssemblyPane } from '../assembly/AssemblyPane';
import { SourceEditor } from '../editor/SourceEditor';
import { ExecuteStrip } from '../execute/ExecuteStrip';
import { useExecutionSession } from '../execute/useExecutionSession';
import { CockpitBar } from '../cockpit/CockpitBar';
import { ProbePane, type ProbeMode, type ProbeTab } from '../probe/ProbePane';
import { ownerChipText } from '../storage/ownerChip';
import { InstrumentHeader } from './InstrumentHeader';
import { ChallengePane } from '../challenges/ChallengePane';
import { OnboardingTour } from '../onboarding/OnboardingTour';
import { CommandPalette, type PaletteCommand } from '../palette/CommandPalette';
import { Analytics } from '@vercel/analytics/react';
import { useOwnerHues, useRelationHighlights } from './hooks';
import { buildRelationIndex } from './relationIndex';
import { resolveSelection } from './selectArtifact';
import './app.css';

/** Reads `#s=` from the URL once; a bad payload is recoverable, never fatal. */
function readSessionFromUrl(): { session: SessionV2 | null; error: string | null } {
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
  const pendingUiRef = useRef<SessionV2['uiState'] | null>(
    initialSessionRef.current.session?.uiState ?? null,
  );
  const autoCompileRef = useRef(initialSessionRef.current.session !== null);
  const challengeCompileRef = useRef(false);
  const [activeChallengeId, setActiveChallengeId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [status, setStatus] = useState<CompilerStatus>('starting');
  const [settings, setSettings] = useState<CompileSettings>(() => {
    const env = initialSessionRef.current?.session?.environment;
    return env === undefined
      ? DEFAULT_COMPILE_SETTINGS
      : {
          optimizerEnabled: env.optimizer.enabled,
          optimizerRuns: env.optimizer.runs,
          viaIR: env.viaIR,
        };
  });
  const [executeFacts, setExecuteFacts] = useState<{
    calls: { fn: string; args: string[] }[];
    cursor: number | null;
  }>({ calls: [], cursor: null });
  const [pendingReplay, setPendingReplay] = useState<{
    calls: { fn: string; args: string[] }[];
    cursor: number | null;
  } | null>(() => {
    const restored = initialSessionRef.current?.session ?? null;
    return restored !== null && restored.calls.length > 0
      ? {
          calls: restored.calls.map((call) => ({ fn: call.fn, args: [...call.args] })),
          cursor: restored.uiState.cursor,
        }
      : null;
  });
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
  const [probeMode, setProbeMode] = useState<ProbeMode>('storage');
  const [probeTab, setProbeTab] = useState<ProbeTab>('accesses');
  const [diagOpen, setDiagOpen] = useState(false);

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
      const raw = await client.compile(source, settings);
      performance.mark('ss:worker-done');
      const normalized = await normalize(`job-${jobCounterRef.current}`, source, raw, settings);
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

  // A loaded challenge compiles automatically (same one-shot pattern).
  useEffect(() => {
    if (status === 'ready' && challengeCompileRef.current) {
      challengeCompileRef.current = false;
      void handleCompile();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, status]);

  // A shared session recompiles automatically once the worker is ready.
  useEffect(() => {
    if (status === 'ready' && autoCompileRef.current) {
      autoCompileRef.current = false;
      void handleCompile();
    }
    // handleCompile is stable enough for this one-shot trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  function currentSession(): SessionV2 | null {
    if (result === null) return null;
    return buildSession({
      sourceUtf8: result.source.utf8,
      selectedContract: selected?.fullyQualifiedName ?? null,
      pin:
        pinnedIndex !== null && selected !== null
          ? { contract: selected.fullyQualifiedName, instructionIndex: pinnedIndex }
          : null,
      settings: {
        optimizerEnabled: result.environment.optimizerEnabled,
        optimizerRuns: result.environment.optimizerRuns,
        viaIR: result.environment.viaIR,
      },
      calls: executeFacts.calls,
      cursor: executeFacts.cursor,
    });
  }

  function handleShare() {
    const session = currentSession();
    if (session === null) return;
    const encoded = encodeSession(session);
    if (encoded.length > URL_BUDGET_CHARS) return;
    const url = `${window.location.origin}${window.location.pathname}#s=${encoded}`;
    setShareUrl(url);
    void navigator.clipboard?.writeText(url).catch(() => {
      // The visible URL field is the fallback when clipboard access is denied.
    });
  }

  function handleExportFile() {
    const session = currentSession();
    if (session === null) return;
    const blob = new Blob([serializeSessionFile(session)], { type: 'application/json' });
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    anchor.download = 'session.slotscope.json';
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  }

  function handleImportFile(file: File) {
    if (file.size > MAX_DECODED_BYTES) {
      setErrorText(
        `This session file could not be imported (too-large: files are capped at ${MAX_DECODED_BYTES} bytes).`,
      );
      return;
    }
    void file.text().then((text) => {
      try {
        const session = parseSessionFile(text);
        // Importing routes through the same restore path as a share URL —
        // one codepath, identical semantics.
        window.location.hash = `#s=${encodeSession(session)}`;
        window.location.reload();
      } catch (error) {
        setErrorText(
          error instanceof SessionDecodeError
            ? `This session file could not be imported (${error.reason}: ${error.message}).`
            : String(error),
        );
      }
    });
  }

  const selected =
    result === null
      ? null
      : (result.artifacts.find((artifact) => artifact.id === selectedId) ?? null);

  // Live share-size fact: measured against the hard 2,000-char URL budget.
  const shareSize = useMemo(() => {
    const session = currentSession();
    if (session === null) return null;
    try {
      return encodeSession(session).length;
    } catch {
      // A session the schema rejects is unshareable, never a crash.
      return null;
    }
    // Recomputed from the same inputs currentSession reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, selected, pinnedIndex, executeFacts]);

  const session = useExecutionSession({
    artifact: selected !== null && selected.deployable ? selected : null,
    replay: pendingReplay,
    onReplayDone: () => setPendingReplay(null),
    onTraceCursorPc: setTracePc,
    onSessionFacts: setExecuteFacts,
    onCallCompleted: (success) => {
      setProbeMode('trace');
      setProbeTab(success ? 'accesses' : 'forensics');
    },
  });

  // A fresh compile returns the probe to the static picture and surfaces
  // diagnostics automatically when any of them is an error.
  useEffect(() => {
    setProbeMode('storage');
    setProbeTab('accesses');
    setDiagOpen(result !== null && result.diagnostics.some((d) => d.severity === 'error'));
  }, [result]);

  const relationIndex = useMemo(
    () => (selected !== null && selected.deployable ? buildRelationIndex(selected) : null),
    [selected],
  );

  // One contract, one hue — shared by the editor spine and the storage grid.
  const { ownerSuffixByContract, ownerSpans } = useOwnerHues(result);

  const ownerClassByContract = useMemo(
    () => new Map([...ownerSuffixByContract].map(([name, suffix]) => [name, `owner-${suffix}`])),
    [ownerSuffixByContract],
  );

  // Global shortcuts: Ctrl/Cmd+K palette, Ctrl/Cmd+Enter compile.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((current) => !current);
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && status === 'ready') {
        event.preventDefault();
        void handleCompile();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // handleCompile reads current state when invoked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  // Escape clears the pin from anywhere.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && pinnedIndex !== null) {
        // An open dialog owns Escape (palette/tour close themselves).
        if (document.querySelector('dialog[open]') !== null) return;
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
  const { traceInstruction, editorHighlights, relatedIndexes } = useRelationHighlights({
    relationIndex,
    selected,
    tracePc,
    cursorByte,
    hoverIndex,
    pinnedIndex,
  });

  const focusSection = (label: string) => () => {
    const section = document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    if (section === null) return;
    section.tabIndex = -1;
    section.scrollIntoView({ block: 'nearest' });
    section.focus();
  };

  const paletteCommands: PaletteCommand[] = [
    {
      id: 'compile',
      label: 'Compile',
      hint: 'Ctrl/⌘⏎',
      enabled: status === 'ready',
      run: () => void handleCompile(),
    },
    {
      id: 'share',
      label: 'Copy share link',
      enabled: shareSize !== null && shareSize <= URL_BUDGET_CHARS,
      run: handleShare,
    },
    {
      id: 'export',
      label: 'Export .slotscope.json',
      enabled: result !== null,
      run: handleExportFile,
    },
    {
      id: 'focus-editor',
      label: 'Focus: source editor',
      enabled: true,
      run: () => document.querySelector<HTMLElement>('.cm-content')?.focus(),
    },
    {
      id: 'focus-assembly',
      label: 'Focus: assembly pane',
      enabled: result !== null,
      run: focusSection('Assembly'),
    },
    {
      id: 'focus-storage',
      label: 'Focus: storage grid',
      enabled: result !== null,
      run: focusSection('Storage'),
    },
    {
      id: 'focus-execute',
      label: 'Focus: execute pane',
      enabled: result !== null,
      run: focusSection('Execute'),
    },
    {
      id: 'focus-challenges',
      label: 'Focus: challenges',
      enabled: result !== null,
      run: focusSection('Challenges'),
    },
    {
      id: 'motion',
      label: overrideReduce ? 'Motion: allow animation' : 'Motion: reduce',
      enabled: true,
      run: () => setOverrideReduce(!overrideReduce),
    },
  ];

  return (
    <main data-effective-motion={effective}>
      <OnboardingTour />
      <InstrumentHeader
        status={status}
        settings={settings}
        onSettings={setSettings}
        resultEnvironment={result?.environment ?? null}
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
            {result !== null && result.artifacts.length > 0 && (
              <label className="ss-source-contract">
                contract{' '}
                <select
                  aria-label="Contract"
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
            {result !== null && (
              <button
                type="button"
                className="ss-diag-toggle"
                aria-expanded={diagOpen}
                onClick={() => setDiagOpen(!diagOpen)}
              >
                DIAG · {result.diagnostics.length}
              </button>
            )}
          </div>
          {result !== null && diagOpen && (
            <div role="region" aria-label="Diagnostics" className="ss-diag-strip">
              {result.diagnostics.length === 0 ? (
                <p>No diagnostics.</p>
              ) : (
                <ol>
                  {result.diagnostics.map((diagnostic, index) => (
                    <li key={index}>
                      {diagnostic.severity} {diagnostic.code ?? ''}: {diagnostic.message}
                      {diagnostic.location !== null
                        ? ` (bytes ${diagnostic.location.byteStart}–${
                            diagnostic.location.byteStart + diagnostic.location.byteLength
                          })`
                        : ' (whole file)'}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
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
            <ProbePane
              result={result}
              artifact={selected}
              session={session}
              mode={probeMode}
              onMode={setProbeMode}
              tab={probeTab}
              onTab={setProbeTab}
              ownerSuffixByContract={ownerSuffixByContract}
              ownerClass={ownerClassByContract}
              ownerChipText={ownerChipText}
            />
          </>
        )}
      </div>

      {result !== null && session.trace !== null && (
        <CockpitBar
          trace={session.trace}
          outcome={session.outcome}
          cursor={session.cursor}
          onCursor={session.setCursor}
        />
      )}

      {result !== null && <ExecuteStrip artifact={selected} session={session} />}

      {result === null && (
        <p className="ss-empty-hint" data-testid="empty-hint">
          Compile to light the instrument: the storage grid, execution, sharing, and challenges all
          appear from real compiler output.
        </p>
      )}

      {result !== null && (
        <div className="ss-lower">
          <section aria-label="Share" className="ss-pane">
            <h2>Share</h2>
            {shareSize !== null && (
              <p className="ss-share-note" data-testid="share-size">
                {shareSize.toLocaleString('en-US')} / {URL_BUDGET_CHARS.toLocaleString('en-US')} URL
                characters
                {shareSize > URL_BUDGET_CHARS && ' — over budget; use the file export instead'}
              </p>
            )}
            <button
              type="button"
              onClick={handleShare}
              disabled={shareSize === null || shareSize > URL_BUDGET_CHARS}
            >
              Copy share link
            </button>{' '}
            <button type="button" onClick={handleExportFile} disabled={result === null}>
              Export .slotscope.json
            </button>{' '}
            <label className="ss-import-label">
              Import session file
              <input
                type="file"
                accept=".json,application/json"
                className="visually-hidden"
                data-testid="import-session"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file !== undefined) handleImportFile(file);
                  event.target.value = '';
                }}
              />
            </label>
            <input
              readOnly
              value={shareUrl ?? ''}
              placeholder="Copy share link to mint a URL"
              aria-label="Share URL"
              data-testid="share-url"
              size={80}
            />
          </section>

          <ChallengePane
            source={source}
            result={result}
            activeId={activeChallengeId}
            onSelect={setActiveChallengeId}
            onLoadChallenge={(sourceUtf8) => {
              challengeCompileRef.current = true;
              setSource(sourceUtf8);
            }}
          />
        </div>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={paletteCommands}
      />

      <p aria-live="polite" data-testid="relation-announcement" className="visually-hidden-live">
        {announcement}
      </p>
      <Analytics />
    </main>
  );
}
