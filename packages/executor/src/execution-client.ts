import type { ExecutionResult } from '@slotscope/domain';
import type { ExecutionWorkerRequest, ExecutionWorkerResponse } from './protocol.ts';

/** The subset of the Worker interface the client uses (injectable for tests). */
export interface ExecutionWorkerLike {
  postMessage(message: ExecutionWorkerRequest): void;
  terminate(): void;
  addEventListener(
    type: 'message',
    listener: (event: { data: ExecutionWorkerResponse }) => void,
  ): void;
  addEventListener(type: 'error', listener: (event: { message?: string }) => void): void;
}

export type ExecutionStatus =
  'uninitialized' | 'starting' | 'ready' | 'executing' | 'replacing' | 'failed';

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

interface PendingJob {
  jobId: number;
  resolve: (result: ExecutionResult) => void;
  reject: (error: ExecutionError) => void;
}

export interface ExecuteInput {
  mode: 'deploy' | 'call';
  payloadHex: string;
  toHex?: string;
  captureTrace?: boolean;
}

/**
 * Execution lifecycle owner, mirroring the compiler client's proven state
 * machine: generation/job ids so a terminated generation can never leak a
 * stale result, cancel-by-termination with a replacement (executor state is
 * intentionally lost — the caller redeploys), one automatic replacement
 * after an unexpected crash, then an explicit retry.
 */
export class ExecutionClient {
  #workerFactory: () => ExecutionWorkerLike;
  #worker: ExecutionWorkerLike | null = null;
  #status: ExecutionStatus = 'uninitialized';
  #generation = 0;
  #workersCreated = 0;
  #jobCounter = 0;
  #currentJob: PendingJob | null = null;
  #readyWaiters: { resolve: () => void; reject: (e: ExecutionError) => void }[] = [];
  #autoReplacedOnce = false;
  #statusListeners = new Set<(status: ExecutionStatus) => void>();
  /** Progress steps for the in-flight job (0 when idle). */
  onProgress: ((stepCount: number) => void) | null = null;

  constructor(workerFactory: () => ExecutionWorkerLike) {
    this.#workerFactory = workerFactory;
  }

  get status(): ExecutionStatus {
    return this.#status;
  }

  get workersCreated(): number {
    return this.#workersCreated;
  }

  get hasPendingJob(): boolean {
    return this.#currentJob !== null;
  }

  onStatusChange(listener: (status: ExecutionStatus) => void): () => void {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  }

  start(): Promise<void> {
    if (this.#status !== 'uninitialized') {
      return Promise.reject(new ExecutionError('worker-error', 'client already started'));
    }
    return this.#spawnWorker('starting');
  }

  execute(input: ExecuteInput): Promise<ExecutionResult> {
    if (this.#status !== 'ready' && this.#status !== 'executing') {
      return Promise.reject(
        new ExecutionError('worker-error', `execute requested while ${this.#status}`),
      );
    }
    if (this.#currentJob !== null) {
      this.#currentJob.reject(
        new ExecutionError('superseded', `job ${this.#currentJob.jobId} superseded`),
      );
      this.#currentJob = null;
    }
    this.#jobCounter += 1;
    const jobId = this.#jobCounter;
    this.#setStatus('executing');
    return new Promise<ExecutionResult>((resolve, reject) => {
      this.#currentJob = { jobId, resolve, reject };
      this.#worker?.postMessage({
        kind: 'execute',
        jobId,
        mode: input.mode,
        payloadHex: input.payloadHex,
        toHex: input.toHex ?? null,
        captureTrace: input.captureTrace === true,
      });
    });
  }

  /** Drops all executor state (deployed contracts) without a worker swap. */
  reset(): void {
    this.#jobCounter += 1;
    this.#worker?.postMessage({ kind: 'reset', jobId: this.#jobCounter });
  }

  /**
   * Terminates the executing generation and verifies a replacement. All
   * executor state is lost by design. A no-op unless executing.
   */
  cancel(): Promise<void> | null {
    if (this.#status !== 'executing') {
      return null;
    }
    this.#currentJob?.reject(
      new ExecutionError('cancelled', `job ${this.#currentJob.jobId} cancelled`),
    );
    this.#currentJob = null;
    this.#terminateWorker();
    return this.#spawnWorker('replacing');
  }

  retry(): Promise<void> {
    if (this.#status !== 'failed') {
      return Promise.reject(
        new ExecutionError('worker-error', `retry requested while ${this.#status}`),
      );
    }
    this.#autoReplacedOnce = false;
    return this.#spawnWorker('replacing');
  }

  dispose(): void {
    this.#terminateWorker();
    this.#setStatus('failed');
    this.#failOutstanding(new ExecutionError('disposed', 'client disposed'));
  }

  #spawnWorker(phase: 'starting' | 'replacing'): Promise<void> {
    this.#setStatus(phase);
    this.#generation += 1;
    this.#workersCreated += 1;
    const generation = this.#generation;
    this.#worker = this.#workerFactory();
    this.#worker.addEventListener('message', (event) => {
      if (generation === this.#generation) this.#onMessage(event.data);
    });
    this.#worker.addEventListener('error', (event) => {
      if (generation === this.#generation)
        this.#onWorkerCrash(event.message ?? 'worker error event');
    });
    return new Promise<void>((resolve, reject) => {
      this.#readyWaiters.push({ resolve, reject });
    });
  }

  #terminateWorker(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#generation += 1;
  }

  #onMessage(message: ExecutionWorkerResponse): void {
    switch (message.kind) {
      case 'ready': {
        this.#setStatus('ready');
        const waiters = this.#readyWaiters;
        this.#readyWaiters = [];
        for (const waiter of waiters) waiter.resolve();
        return;
      }
      case 'progress': {
        if (this.#currentJob !== null && message.jobId === this.#currentJob.jobId) {
          this.onProgress?.(message.stepCount);
        }
        return;
      }
      case 'result': {
        if (this.#currentJob === null || message.jobId !== this.#currentJob.jobId) {
          return; // superseded or stale generation: ignored by design
        }
        const job = this.#currentJob;
        this.#currentJob = null;
        this.#autoReplacedOnce = false;
        this.#setStatus('ready');
        job.resolve(message.result);
        return;
      }
      case 'reset-done': {
        return;
      }
      case 'error': {
        if (this.#currentJob === null || message.jobId !== this.#currentJob.jobId) {
          return;
        }
        const job = this.#currentJob;
        this.#currentJob = null;
        this.#setStatus('ready');
        job.reject(new ExecutionError('execute-crash', message.message));
        return;
      }
      case 'fatal': {
        this.#terminateWorker();
        this.#setStatus('failed');
        this.#failOutstanding(new ExecutionError('fatal', `${message.code}: ${message.message}`));
        return;
      }
    }
  }

  #onWorkerCrash(message: string): void {
    this.#currentJob?.reject(new ExecutionError('worker-error', message));
    this.#currentJob = null;
    this.#terminateWorker();
    if (this.#autoReplacedOnce) {
      this.#setStatus('failed');
      this.#failOutstanding(
        new ExecutionError('worker-error', `repeated worker crash: ${message}`),
      );
      return;
    }
    this.#autoReplacedOnce = true;
    void this.#spawnWorker('replacing').catch(() => {
      // Replacement failure already parked the client in `failed`.
    });
  }

  #failOutstanding(error: ExecutionError): void {
    const waiters = this.#readyWaiters;
    this.#readyWaiters = [];
    for (const waiter of waiters) waiter.reject(error);
    this.#currentJob?.reject(error);
    this.#currentJob = null;
  }

  #setStatus(status: ExecutionStatus): void {
    this.#status = status;
    for (const listener of this.#statusListeners) listener(status);
  }
}

export function createExecutionClient(workerFactory: () => ExecutionWorkerLike): ExecutionClient {
  return new ExecutionClient(workerFactory);
}
