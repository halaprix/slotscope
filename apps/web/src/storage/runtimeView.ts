import type { SemanticResolution, TraceObservations } from '@slotscope/domain';

export interface StorageRuntimeView {
  /** Decimal slot → the last 32-byte word observed at or before the cursor. */
  readonly wordsBySlot: ReadonlyMap<string, string>;
  /** Raw Layer-1 facts, so the grid can reconstruct derived slots itself. It
   * needs the declared-slot set to do that, which only the grid knows. */
  readonly observations: TraceObservations | null;
  readonly resolutions: readonly SemanticResolution[];
}

const EMPTY: StorageRuntimeView = {
  wordsBySlot: new Map(),
  observations: null,
  resolutions: [],
};

/**
 * What the machine has said about persistent slots so far, folded for the
 * static grid.
 *
 * Observations rather than a state replay, deliberately: a slot that was only
 * READ still yields a value here, which is the only way pre-existing state
 * becomes visible. Reads and writes are both "last one at or before the cursor
 * wins", matching the bookkeeping the semantics resolver already performs.
 *
 * Honest limit: these are last-OBSERVED words, not post-revert final state. A
 * write inside a frame that later reverted still appears, so callers must say
 * "observed", never "final".
 */
export function buildRuntimeView(
  trace: { observations: TraceObservations | null } | null,
  resolutions: readonly SemanticResolution[],
  cursor: number,
  /**
   * Which address space to read. Transient storage is numbered from 0 in its
   * own space, so mixing the kinds would put one space's words on the other's
   * slots.
   */
  space: 'persistent' | 'transient' = 'persistent',
): StorageRuntimeView {
  if (trace === null && resolutions.length === 0) return EMPTY;

  const wordsBySlot = new Map<string, string>();
  const observations = trace?.observations ?? null;
  if (observations !== null) {
    const wanted = space === 'transient' ? ['tload', 'tstore'] : ['sload', 'sstore'];
    for (const access of observations.storage) {
      if (!wanted.includes(access.kind)) continue;
      if (access.stepIndex > cursor) continue;
      if (access.valueHex === null) continue;
      wordsBySlot.set(BigInt(`0x${access.slotHex}`).toString(), access.valueHex);
    }
  }

  return { wordsBySlot, observations, resolutions };
}
