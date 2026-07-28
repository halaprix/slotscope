/**
 * Challenge contract (ADR 0004 §3). Challenges are data; the app derives
 * every measured expected answer at runtime from compiler/executor output —
 * definitions never hardcode a slot, hash, or label that could drift.
 */

export type ChallengeTrack = 'layout' | 'derivation';

/** What to measure; the engine derives the expected answer at runtime. */
export type ChallengeQuestion =
  | { readonly kind: 'slot-of-variable'; readonly variable: string }
  | { readonly kind: 'byte-offset-of-variable'; readonly variable: string }
  | {
      readonly kind: 'slot-of-access';
      readonly callFn: string;
      readonly callArgs: readonly string[];
      readonly accessIndex: number;
    }
  | {
      readonly kind: 'label-of-access';
      readonly callFn: string;
      readonly callArgs: readonly string[];
      readonly accessIndex: number;
    };

/** Conceptual multiple-choice check — about ideas, not measured values. */
export interface ComprehensionCheck {
  readonly question: string;
  readonly options: readonly string[];
  readonly correctIndex: number;
}

export interface ChallengeDefinition {
  readonly id: string;
  readonly track: ChallengeTrack;
  readonly title: string;
  /** The task statement shown to the learner. */
  readonly prompt: string;
  readonly sourceUtf8: string;
  readonly contractName: string;
  /** Calls replayed before the question's own call (state setup). */
  readonly setupCalls: readonly { readonly fn: string; readonly args: readonly string[] }[];
  readonly question: ChallengeQuestion;
  readonly hints: readonly string[];
  /** Shown after a correct answer (or reveal). */
  readonly explanation: string;
  readonly check: ComprehensionCheck;
}
