/**
 * Layer-3 semantic resolution (v0.5). A resolver is a pure, deterministic
 * function over the FROZEN v0.2 observations (ADR 0003) plus the static
 * layout — re-running it never mutates the trace. Statuses are honest:
 * `exact` only when every derivation hop is grounded in Layer-1 facts,
 * `inferred` when only the shadow stack suggests it, `unresolved` otherwise.
 */

export type ResolutionStatus = 'exact' | 'inferred' | 'unresolved';

/** One hop of a derivation chain; depth drives the KeccakFlow rendering. */
export interface ReasoningNode {
  readonly fact: string;
  readonly depth: number;
  /** The observation step grounding this hop, when one exists. */
  readonly stepIndex?: number;
}

/** One decoded value inside the accessed slot (packed slots yield several). */
export interface ResolvedValue {
  readonly path: string;
  readonly typeLabel: string;
  readonly display: string;
}

export interface SemanticResolution {
  /** `step-<stepIndex>`: one storage access per step. */
  readonly accessId: string;
  readonly stepIndex: number;
  readonly kind: 'sload' | 'sstore' | 'tload' | 'tstore';
  readonly status: ResolutionStatus;
  /** Human name for the slot, e.g. `allowance[0x…][0x…]`; null if unresolved. */
  readonly label: string | null;
  readonly decodedValues: readonly ResolvedValue[];
  readonly reasoning: readonly ReasoningNode[];
  /** Static variable this access ultimately belongs to (for grid grouping). */
  readonly baseVariable: string | null;
  /** Cancun access-cost display fact (not a gas model); null until known. */
  readonly accessCostNote: string | null;
  /** String storage-form migration triggered by this write, if any. */
  readonly migration: 'to-long' | 'to-short' | null;
  /** Last value seen for this slot earlier in the trace; null on first touch. */
  readonly previousValueHex: string | null;
}
