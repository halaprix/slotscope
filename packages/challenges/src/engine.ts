/**
 * The local validator (ADR 0004 §3): expected answers derive at runtime
 * from the same compiler/executor output the panes display. Compiler output
 * is the only truth — a challenge can never disagree with the instrument.
 */
import type {
  ChallengeDefinition,
  ChallengeQuestion,
  ContractArtifact,
  TraceObservations,
} from '@slotscope/domain';
import { trimHexZeros } from '@slotscope/domain';
import { resolveAccesses } from '@slotscope/semantics';

export class ChallengeDerivationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChallengeDerivationError';
  }
}

/**
 * Runs setup calls + the question call; resolves to the LAST call's
 * observations plus the steps the instrument itself would resolve against
 * the outer layout (depth-0 only) — so a challenge can never accept a label
 * the visible instrument honestly refuses.
 */
export interface RunResult {
  readonly observations: TraceObservations;
  readonly resolvableSteps: ReadonlySet<number>;
}

export type RunCalls = (
  calls: readonly { fn: string; args: readonly string[] }[],
) => Promise<RunResult>;

/** Derive the canonical expected answer for a challenge, at runtime. */
export async function deriveExpected(
  challenge: ChallengeDefinition,
  artifact: ContractArtifact,
  runCalls: RunCalls,
): Promise<string> {
  const question = challenge.question;
  if (question.kind === 'slot-of-variable' || question.kind === 'byte-offset-of-variable') {
    const entry = artifact.storageLayout?.storage.find(
      (candidate) => candidate.label === question.variable,
    );
    if (entry === undefined) {
      throw new ChallengeDerivationError(
        `variable "${question.variable}" is not in ${challenge.contractName}'s storage layout`,
      );
    }
    return question.kind === 'slot-of-variable' ? String(entry.slot) : String(entry.offset);
  }

  const { observations, resolvableSteps } = await runCalls([
    ...challenge.setupCalls,
    { fn: question.callFn, args: question.callArgs },
  ]);
  const access = observations.storage[question.accessIndex];
  if (access === undefined) {
    throw new ChallengeDerivationError(
      `the call recorded ${observations.storage.length} accesses; index ${question.accessIndex} does not exist`,
    );
  }
  if (question.kind === 'slot-of-access') {
    return `0x${trimHexZeros(access.slotHex)}`;
  }
  const resolution = resolveAccesses(observations, artifact.storageLayout, {
    resolvableSteps,
  })[question.accessIndex];
  if (resolution?.label == null) {
    throw new ChallengeDerivationError(
      `access ${question.accessIndex} resolves to no label — label-of-access does not apply`,
    );
  }
  return resolution.label;
}

/** Compare a learner's answer against the derived expectation. */
export function checkAnswer(question: ChallengeQuestion, expected: string, given: string): boolean {
  const trimmedGiven = given.trim();
  if (trimmedGiven.length === 0) return false;
  if (question.kind === 'label-of-access') {
    return trimmedGiven.replace(/\s+/gu, '') === expected.replace(/\s+/gu, '');
  }
  // Numeric questions accept decimal or 0x hex, compared as values.
  const parse = (text: string): bigint | null => {
    try {
      return BigInt(text);
    } catch {
      return null;
    }
  };
  const expectedValue = parse(expected);
  const givenValue = parse(trimmedGiven.toLowerCase());
  return expectedValue !== null && givenValue !== null && expectedValue === givenValue;
}
