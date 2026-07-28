/**
 * Timeline step modes (X6) over the immutable step stream. Pure functions:
 * given steps and a cursor, return the next cursor. All results are clamped
 * to [0, steps.length - 1].
 */
import type { ExecutionStep } from '@slotscope/domain';

function clamp(steps: readonly ExecutionStep[], cursor: number): number {
  return Math.min(Math.max(cursor, 0), Math.max(steps.length - 1, 0));
}

export function stepNext(steps: readonly ExecutionStep[], cursor: number): number {
  return clamp(steps, cursor + 1);
}

export function stepPrev(steps: readonly ExecutionStep[], cursor: number): number {
  return clamp(steps, cursor - 1);
}

/**
 * Step over: advance one step, but if that step enters a nested frame, run
 * to the next step at or above the current depth (or the end of the trace).
 */
export function stepOver(steps: readonly ExecutionStep[], cursor: number): number {
  const current = steps[cursor];
  const next = steps[cursor + 1];
  if (current === undefined || next === undefined) return clamp(steps, cursor + 1);
  if (next.depth <= current.depth) return cursor + 1;
  for (let i = cursor + 2; i < steps.length; i += 1) {
    if (steps[i]!.depth <= current.depth) return i;
  }
  return steps.length - 1;
}

/**
 * Step out: run to the first step below the current depth (the caller frame),
 * or the end of the trace when already in the outer frame.
 */
export function stepOut(steps: readonly ExecutionStep[], cursor: number): number {
  const current = steps[cursor];
  if (current === undefined) return clamp(steps, cursor);
  for (let i = cursor + 1; i < steps.length; i += 1) {
    if (steps[i]!.depth < current.depth) return i;
  }
  return steps.length - 1;
}
