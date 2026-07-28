/**
 * Immutable execution trace (v0.2 Stepper). Machine state at a cursor is the
 * state BEFORE executing that step. Keyframes carry full state on a fixed
 * cadence; the steps between carry deltas only. After the v0.2 architecture
 * freeze these shapes are stable public internal contracts.
 */
import type { ExecutionStep } from './executor.ts';

/** Full machine state before a step executes. All hex is lowercase, no 0x. */
export interface TraceMachineState {
  /** 32-byte words, bottom first (top of stack is the last element). */
  readonly stackHex: readonly string[];
  /** Full memory image. */
  readonly memoryHex: string;
  /** Persistent-storage writes performed so far in this run: slot → value. */
  readonly storageWrites: Readonly<Record<string, string>>;
  /** Transient-storage (EIP-1153) writes so far in this run: slot → value. */
  readonly transientWrites: Readonly<Record<string, string>>;
}

export interface TraceKeyframe {
  readonly stepIndex: number;
  readonly state: TraceMachineState;
}

/** Change from the state before step N to the state before step N+1. */
export interface TraceStepDelta {
  /** Number of values removed from the top of the stack. */
  readonly stackPops: number;
  /** Values then pushed (bottom first). */
  readonly stackPushes: readonly string[];
  /** 32-byte-aligned memory words that changed: word index → word hex. */
  readonly memoryWordWrites: readonly { readonly wordIndex: number; readonly wordHex: string }[];
  /** New total memory length in bytes (memory only grows). */
  readonly memoryByteLength: number;
  /** SSTORE performed by this step, if any. */
  readonly storageWrite: { readonly slotHex: string; readonly valueHex: string } | null;
  /** TSTORE performed by this step, if any. */
  readonly transientWrite: { readonly slotHex: string; readonly valueHex: string } | null;
}

export interface EncodedTrace {
  readonly keyframeInterval: number;
  readonly stepCount: number;
  /**
   * Steps the run executed beyond stepCount, dropped by the memory guard.
   * Zero for complete traces; never silently nonzero — the UI must say so.
   */
  readonly truncatedStepCount: number;
  readonly steps: readonly ExecutionStep[];
  readonly keyframes: readonly TraceKeyframe[];
  /** deltas[i] transforms state-before-step-i into state-before-step-i+1. */
  readonly deltas: readonly TraceStepDelta[];
}
