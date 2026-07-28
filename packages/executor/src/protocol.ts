/**
 * Concrete v0.2 execution-worker protocol (implementation detail, mirrors the
 * compiler worker's proven shape). Structured clone carries bigints, so
 * ExecutionResult crosses the boundary unserialized.
 */
import type { ExecutionResult } from '@slotscope/domain';

export interface ExecuteRequest {
  kind: 'execute';
  jobId: number;
  mode: 'deploy' | 'call';
  /** Creation bytecode (deploy) or calldata (call); hex, no 0x. */
  payloadHex: string;
  /** Target address for calls; ignored for deploys. */
  toHex: string | null;
  captureTrace: boolean;
}

/** Drops all executor state (deployed contracts, storage). */
export interface ResetRequest {
  kind: 'reset';
  jobId: number;
}

export type ExecutionWorkerRequest = ExecuteRequest | ResetRequest;

export interface ExecReadyResponse {
  kind: 'ready';
}

export interface ExecProgressResponse {
  kind: 'progress';
  jobId: number;
  stepCount: number;
}

export interface ExecResultResponse {
  kind: 'result';
  jobId: number;
  result: ExecutionResult;
}

export interface ExecResetDoneResponse {
  kind: 'reset-done';
  jobId: number;
}

export interface ExecErrorResponse {
  kind: 'error';
  jobId: number;
  code: 'execute-crash';
  message: string;
}

export interface ExecFatalResponse {
  kind: 'fatal';
  code: 'init-failure';
  message: string;
}

export type ExecutionWorkerResponse =
  | ExecReadyResponse
  | ExecProgressResponse
  | ExecResultResponse
  | ExecResetDoneResponse
  | ExecErrorResponse
  | ExecFatalResponse;
