/**
 * ExecutorAdapter (roadmap §5.2): the seam between SlotScope and any EVM
 * implementation. v0.2 ships exactly one adapter (EthereumJS, Cancun).
 * After the v0.2 architecture freeze these identities are stable public
 * internal contracts — changes require a schema migration and an ADR.
 */

import type { TraceObservations } from './observations.ts';
import type { EncodedTrace } from './trace.ts';

/** One executed EVM step with stable identity. */
export interface ExecutionStep {
  /** Monotonic, 0-based across the whole run. */
  readonly stepIndex: number;
  /** Call-frame identity: 0 = outer frame, then monotonic per frame creation. */
  readonly frameId: number;
  readonly pc: number;
  readonly opcode: string;
  /** Raw gas remaining before the step executes. */
  readonly gasLeft: bigint;
  readonly depth: number;
}

/** One LOG0–LOG4 emission, read from real operands at the emitting step. */
export interface LogObservation {
  readonly stepIndex: number;
  /** topic words (64 hex chars each), in order; LOG0 has none. */
  readonly topicsHex: readonly string[];
  /** Event data bytes (hex, no 0x). */
  readonly dataHex: string;
}

export interface ExecutionResult {
  readonly success: boolean;
  /** Hex without 0x; empty when nothing was returned. */
  readonly returnDataHex: string;
  readonly gasUsed: bigint;
  /** Hex address without 0x; only present for deployments. */
  readonly createdAddressHex: string | null;
  /** Revert/exception description when success is false. */
  readonly errorMessage: string | null;
  readonly steps: readonly ExecutionStep[];
  /** Keyframe/delta trace; present when captureTrace was requested. */
  readonly trace: EncodedTrace | null;
  /** Keccak/storage observations; present when captureTrace was requested. */
  readonly observations: TraceObservations | null;
  /** LOG0–LOG4 emissions; present when captureTrace was requested (v1.0). */
  readonly logs: readonly LogObservation[] | null;
}

export interface ExecutionOptions {
  /** Capture full machine state (keyframes + deltas) for replay-to-cursor. */
  readonly captureTrace?: boolean;
  /** Keyframe cadence override (default 512; 1 = every step a keyframe). */
  readonly keyframeInterval?: number;
}

export interface DeployRequest {
  /** Creation bytecode (hex, no 0x) with constructor args already appended. */
  readonly creationBytecodeHex: string;
}

export interface CallRequest {
  /** Target address (hex, no 0x). */
  readonly toHex: string;
  /** Calldata (hex, no 0x): selector plus ABI-encoded args. */
  readonly dataHex: string;
}

export interface ExecutorAdapter {
  deploy(request: DeployRequest, options?: ExecutionOptions): Promise<ExecutionResult>;
  call(request: CallRequest, options?: ExecutionOptions): Promise<ExecutionResult>;
}
