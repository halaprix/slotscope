import {
  deepFreeze,
  type EncodedTrace,
  type ExecutionStep,
  type TraceKeyframe,
  type TraceMachineState,
  type TraceStepDelta,
} from '@slotscope/domain';

export const DEFAULT_KEYFRAME_INTERVAL = 512;

/**
 * Memory guard: snapshots beyond this are dropped and reported as truncated
 * (plan X9). A 200k-step trace of 32-byte-word snapshots is already far past
 * anything the v0.2 UI can present usefully.
 */
export const MAX_CAPTURED_STEPS = 200_000;

const WORD_CHARS = 64; // 32 bytes

/** Transient full snapshot captured while the EVM runs (before each step). */
export interface CapturedStep {
  readonly step: ExecutionStep;
  readonly stackHex: readonly string[];
  readonly memoryHex: string;
  /** Cumulative persistent writes up to (not including) this step. */
  readonly storageWrites: Readonly<Record<string, string>>;
  /** Cumulative transient writes up to (not including) this step. */
  readonly transientWrites: Readonly<Record<string, string>>;
}

function stateOf(captured: CapturedStep): TraceMachineState {
  return {
    stackHex: captured.stackHex,
    memoryHex: captured.memoryHex,
    storageWrites: captured.storageWrites,
    transientWrites: captured.transientWrites,
  };
}

function memoryWordDiff(before: string, after: string): { wordIndex: number; wordHex: string }[] {
  const writes: { wordIndex: number; wordHex: string }[] = [];
  const wordCount = Math.ceil(after.length / WORD_CHARS);
  for (let w = 0; w < wordCount; w += 1) {
    const beforeWord = before.slice(w * WORD_CHARS, (w + 1) * WORD_CHARS).padEnd(WORD_CHARS, '0');
    const afterWord = after.slice(w * WORD_CHARS, (w + 1) * WORD_CHARS).padEnd(WORD_CHARS, '0');
    if (beforeWord !== afterWord) writes.push({ wordIndex: w, wordHex: afterWord });
  }
  return writes;
}

function singleNewEntry(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>,
): { slotHex: string; valueHex: string } | null {
  for (const [slot, value] of Object.entries(after)) {
    if (before[slot] !== value) return { slotHex: slot, valueHex: value };
  }
  return null;
}

/**
 * Full snapshot stream → keyframes + per-step deltas. Deterministic for
 * equal captures; the result is deeply frozen.
 */
export function encodeTrace(
  captured: readonly CapturedStep[],
  keyframeInterval: number | undefined = DEFAULT_KEYFRAME_INTERVAL,
  truncatedStepCount = 0,
): EncodedTrace {
  keyframeInterval ??= DEFAULT_KEYFRAME_INTERVAL;
  if (keyframeInterval < 1) throw new RangeError('keyframeInterval must be >= 1');
  const keyframes: TraceKeyframe[] = [];
  const deltas: TraceStepDelta[] = [];

  for (let i = 0; i < captured.length; i += 1) {
    const current = captured[i]!;
    if (i % keyframeInterval === 0) {
      keyframes.push({ stepIndex: i, state: stateOf(current) });
    }
    if (i + 1 < captured.length) {
      const next = captured[i + 1]!;
      // Stack delta: shared prefix stays, the rest is pops then pushes.
      let prefix = 0;
      while (
        prefix < current.stackHex.length &&
        prefix < next.stackHex.length &&
        current.stackHex[prefix] === next.stackHex[prefix]
      ) {
        prefix += 1;
      }
      deltas.push({
        stackPops: current.stackHex.length - prefix,
        stackPushes: next.stackHex.slice(prefix),
        memoryWordWrites: memoryWordDiff(current.memoryHex, next.memoryHex),
        memoryByteLength: next.memoryHex.length / 2,
        storageWrite: singleNewEntry(current.storageWrites, next.storageWrites),
        transientWrite: singleNewEntry(current.transientWrites, next.transientWrites),
      });
    }
  }

  return deepFreeze({
    keyframeInterval,
    stepCount: captured.length,
    truncatedStepCount,
    steps: captured.map((entry) => entry.step),
    keyframes,
    deltas,
  });
}

/**
 * Replay-to-cursor: nearest keyframe at or before the cursor plus forward
 * deltas. Returns the machine state BEFORE executing step `cursor`.
 */
export function replayToCursor(trace: EncodedTrace, cursor: number): TraceMachineState {
  if (!Number.isInteger(cursor) || cursor < 0 || cursor >= trace.stepCount) {
    throw new RangeError(`cursor ${cursor} out of range 0..${trace.stepCount - 1}`);
  }
  const keyframe = trace.keyframes[Math.floor(cursor / trace.keyframeInterval)];
  if (keyframe === undefined || keyframe.stepIndex > cursor) {
    throw new Error(`no keyframe at or before cursor ${cursor}`);
  }

  const stack = [...keyframe.state.stackHex];
  // Memory as words for cheap patching.
  const words: string[] = [];
  for (let c = 0; c < keyframe.state.memoryHex.length; c += WORD_CHARS) {
    words.push(keyframe.state.memoryHex.slice(c, c + WORD_CHARS).padEnd(WORD_CHARS, '0'));
  }
  let memoryByteLength = keyframe.state.memoryHex.length / 2;
  const storageWrites: Record<string, string> = { ...keyframe.state.storageWrites };
  const transientWrites: Record<string, string> = { ...keyframe.state.transientWrites };

  for (let i = keyframe.stepIndex; i < cursor; i += 1) {
    const delta = trace.deltas[i]!;
    stack.length -= delta.stackPops;
    stack.push(...delta.stackPushes);
    for (const write of delta.memoryWordWrites) {
      while (words.length <= write.wordIndex) words.push('0'.repeat(WORD_CHARS));
      words[write.wordIndex] = write.wordHex;
    }
    memoryByteLength = delta.memoryByteLength;
    if (delta.storageWrite !== null) {
      storageWrites[delta.storageWrite.slotHex] = delta.storageWrite.valueHex;
    }
    if (delta.transientWrite !== null) {
      transientWrites[delta.transientWrite.slotHex] = delta.transientWrite.valueHex;
    }
  }

  return {
    stackHex: stack,
    memoryHex: words.join('').slice(0, memoryByteLength * 2),
    storageWrites,
    transientWrites,
  };
}
