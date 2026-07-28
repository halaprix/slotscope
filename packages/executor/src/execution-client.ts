import type { ExecutionResult } from '@slotscope/domain';
import {
  WorkerLifecycleClient,
  type LifecycleStatus,
  type WorkerHandle,
} from '@slotscope/lifecycle';
import type { ExecutionWorkerRequest, ExecutionWorkerResponse } from './protocol.ts';

/** The subset of the Worker interface the client uses (injectable for tests). */
export type ExecutionWorkerLike = WorkerHandle<ExecutionWorkerRequest, ExecutionWorkerResponse>;

export type ExecutionStatus = LifecycleStatus<'executing'>;

export type ExecutionErrorCode =
  'superseded' | 'cancelled' | 'execute-crash' | 'worker-error' | 'fatal' | 'disposed';

export class ExecutionError extends Error {
  readonly code: ExecutionErrorCode;

  constructor(code: ExecutionErrorCode, message: string) {
    super(message);
    this.name = 'ExecutionError';
    this.code = code;
  }
}

export interface ExecuteInput {
  mode: 'deploy' | 'call';
  payloadHex: string;
  toHex?: string;
  captureTrace?: boolean;
}

/**
 * Execution lifecycle owner: the shared worker state machine (see
 * @slotscope/lifecycle for the rules) with the execute-specific protocol.
 * Cancellation terminates the generation, which by design loses all executor
 * state (deployed contracts) — callers redeploy.
 */
export class ExecutionClient extends WorkerLifecycleClient<
  ExecutionWorkerRequest,
  ExecutionWorkerResponse,
  ExecutionResult,
  void,
  'executing'
> {
  /** Progress steps for the in-flight job. */
  onProgress: ((stepCount: number) => void) | null = null;

  constructor(workerFactory: () => ExecutionWorkerLike) {
    super(workerFactory, 'executing');
  }

  execute(input: ExecuteInput): Promise<ExecutionResult> {
    return this.submitJob((jobId) => ({
      kind: 'execute',
      jobId,
      mode: input.mode,
      payloadHex: input.payloadHex,
      toHex: input.toHex ?? null,
      captureTrace: input.captureTrace === true,
    }));
  }

  /** Drops all executor state (deployed contracts) without a worker swap. */
  reset(): void {
    this.postMessage({ kind: 'reset', jobId: this.takeJobId() });
  }

  protected makeError(code: string, message: string): Error {
    return new ExecutionError(code as ExecutionErrorCode, message);
  }

  protected handleMessage(message: ExecutionWorkerResponse): void {
    switch (message.kind) {
      case 'ready':
        this.markReady(undefined);
        return;
      case 'progress':
        if (this.isCurrentJob(message.jobId)) this.onProgress?.(message.stepCount);
        return;
      case 'result':
        this.completeJob(message.jobId, message.result);
        return;
      case 'reset-done':
        return;
      case 'error':
        this.failJob(message.jobId, 'execute-crash', message.message);
        return;
      case 'fatal':
        this.fatal(`${message.code}: ${message.message}`);
        return;
    }
  }
}

export function createExecutionClient(workerFactory: () => ExecutionWorkerLike): ExecutionClient {
  return new ExecutionClient(workerFactory);
}
