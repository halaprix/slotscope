import { useMemo, useState } from 'react';
import {
  CHALLENGES,
  checkAnswer,
  deriveExpected,
  loadProgress,
  saveProgress,
} from '@slotscope/challenges';
import type { ChallengeDefinition, CompilationResult, TraceObservations } from '@slotscope/domain';
import {
  createExecutionClient,
  encodeCall,
  functionSignature,
  type AbiFunction,
} from '@slotscope/executor';
import ExecutionWorker from '@slotscope/executor/worker?worker';

type CheckState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'correct'; expected: string }
  | { phase: 'incorrect' }
  | { phase: 'error'; message: string };

/**
 * Challenge shell (v1.0 D1/D2): pick a track, load the challenge source into
 * the real instrument, answer by measuring — the validator derives the
 * expected answer from the same compiler/executor output the panes show.
 */
export function ChallengePane({
  source,
  result,
  activeId,
  onSelect,
  onLoadChallenge,
}: {
  source: string;
  result: CompilationResult | null;
  /** Lifted: the pane unmounts during recompiles; the selection must not. */
  activeId: string | null;
  onSelect: (id: string | null) => void;
  onLoadChallenge: (sourceUtf8: string) => void;
}) {
  const [answer, setAnswer] = useState('');
  const [state, setState] = useState<CheckState>({ phase: 'idle' });
  const [hintsShown, setHintsShown] = useState(0);
  const [checkChoice, setCheckChoice] = useState<number | null>(null);
  const [progress, setProgress] = useState(() => loadProgress(window.localStorage));

  const active = CHALLENGES.find((challenge) => challenge.id === activeId) ?? null;
  const tracks = useMemo(() => {
    const byTrack = new Map<string, ChallengeDefinition[]>();
    for (const challenge of CHALLENGES) {
      byTrack.set(challenge.track, [...(byTrack.get(challenge.track) ?? []), challenge]);
    }
    return [...byTrack.entries()];
  }, []);

  const compiled = active !== null && result !== null && result.source.utf8 === active.sourceUtf8;
  const loaded = active !== null && source === active.sourceUtf8;
  const artifact = compiled
    ? (result.artifacts.find((candidate) => candidate.contractName === active.contractName) ?? null)
    : null;

  function selectChallenge(id: string) {
    onSelect(id);
    setAnswer('');
    setState({ phase: 'idle' });
    setHintsShown(0);
    setCheckChoice(null);
  }

  async function runCalls(
    calls: readonly { fn: string; args: readonly string[] }[],
  ): Promise<{ observations: TraceObservations; resolvableSteps: ReadonlySet<number> }> {
    if (artifact === null) throw new Error('challenge contract is not compiled');
    const client = createExecutionClient(() => new ExecutionWorker());
    try {
      await client.start();
      const deployed = await client.execute({
        mode: 'deploy',
        payloadHex: artifact.creationBytecodeHex,
      });
      if (!deployed.success || deployed.createdAddressHex === null) {
        throw new Error('challenge contract failed to deploy');
      }
      let observations: TraceObservations | null = null;
      let resolvableSteps: ReadonlySet<number> = new Set();
      for (const [index, call] of calls.entries()) {
        const fn = artifact.abi.find(
          (item) => item.type === 'function' && functionSignature(item as AbiFunction) === call.fn,
        ) as AbiFunction | undefined;
        if (fn === undefined) throw new Error(`function ${call.fn} is not in the ABI`);
        const executed = await client.execute({
          mode: 'call',
          toHex: deployed.createdAddressHex,
          payloadHex: encodeCall(fn, call.args as string[]),
          captureTrace: index === calls.length - 1,
        });
        if (!executed.success) throw new Error(`challenge call ${call.fn} reverted`);
        observations = executed.observations;
        // Same rule as the instrument: only outer-frame steps resolve.
        resolvableSteps = new Set(
          executed.steps.filter((step) => step.depth === 0).map((step) => step.stepIndex),
        );
      }
      if (observations === null) throw new Error('the challenge call produced no observations');
      return { observations, resolvableSteps };
    } finally {
      client.dispose();
    }
  }

  async function handleCheck() {
    if (active === null || artifact === null) return;
    setState({ phase: 'checking' });
    try {
      const expected = await deriveExpected(active, artifact, runCalls);
      if (checkAnswer(active.question, expected, answer)) {
        setState({ phase: 'correct', expected });
        setProgress(
          saveProgress(window.localStorage, active.id, {
            solved: true,
            checkCorrect: progress[active.id]?.checkCorrect ?? false,
          }),
        );
      } else {
        setState({ phase: 'incorrect' });
      }
    } catch (error) {
      setState({ phase: 'error', message: String(error) });
    }
  }

  function handleComprehension(index: number) {
    if (active === null) return;
    setCheckChoice(index);
    if (index === active.check.correctIndex) {
      setProgress(
        saveProgress(window.localStorage, active.id, {
          solved: progress[active.id]?.solved ?? true,
          checkCorrect: true,
        }),
      );
    }
  }

  return (
    <section aria-label="Challenges" className="ss-pane ss-challenges" data-testid="challenges">
      <h2>Challenges</h2>
      {tracks.map(([track, challenges]) => (
        <div key={track} className="ss-challenge-track">
          <h3>{track === 'layout' ? 'Layout track' : 'Derivation track'}</h3>
          <ul>
            {challenges.map((challenge) => (
              <li key={challenge.id}>
                <button
                  type="button"
                  className={challenge.id === activeId ? 'is-trace' : ''}
                  onClick={() => selectChallenge(challenge.id)}
                >
                  {challenge.title}
                  {progress[challenge.id]?.solved === true && (
                    <span className="ss-challenge-done" aria-label="solved">
                      {' '}
                      ✓
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {active !== null && (
        <div className="ss-challenge-active" data-testid="challenge-active">
          <h3>{active.title}</h3>
          <p>{active.prompt}</p>
          {!loaded && (
            <button type="button" onClick={() => onLoadChallenge(active.sourceUtf8)}>
              Load challenge source
            </button>
          )}
          {loaded && !compiled && <p>Compile the loaded source to start measuring.</p>}
          {compiled && artifact === null && (
            <p role="alert">
              Contract {active.contractName} was not found in the compiled artifacts.
            </p>
          )}
          {artifact !== null && (
            <>
              <label>
                Your answer{' '}
                <input
                  value={answer}
                  data-testid="challenge-answer"
                  onChange={(event) => setAnswer(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void handleCheck();
                  }}
                />
              </label>{' '}
              <button
                type="button"
                onClick={() => void handleCheck()}
                disabled={state.phase === 'checking'}
              >
                Check
              </button>
              {hintsShown < active.hints.length && (
                <button type="button" onClick={() => setHintsShown(hintsShown + 1)}>
                  Hint ({hintsShown}/{active.hints.length} shown)
                </button>
              )}
              {active.hints.slice(0, hintsShown).map((hint, index) => (
                <p key={index} className="ss-challenge-hint">
                  {hint}
                </p>
              ))}
              {state.phase === 'incorrect' && (
                <p role="alert" data-testid="challenge-incorrect">
                  Not yet — measure it in the instrument.
                </p>
              )}
              {state.phase === 'error' && <p role="alert">{state.message}</p>}
              {state.phase === 'correct' && (
                <div data-testid="challenge-correct">
                  <p>
                    Correct: <span className="ss-measured">{state.expected}</span>
                  </p>
                  <p>{active.explanation}</p>
                  <fieldset className="ss-challenge-check">
                    <legend>{active.check.question}</legend>
                    {active.check.options.map((option, index) => (
                      <label key={index}>
                        <input
                          type="radio"
                          name={`check-${active.id}`}
                          checked={checkChoice === index}
                          onChange={() => handleComprehension(index)}
                        />{' '}
                        {option}
                      </label>
                    ))}
                    {checkChoice !== null && (
                      <p data-testid="comprehension-result">
                        {checkChoice === active.check.correctIndex
                          ? 'Right — that is the mechanism.'
                          : 'Not quite; look at the explanation again.'}
                      </p>
                    )}
                  </fieldset>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
