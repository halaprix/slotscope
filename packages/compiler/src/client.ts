import type { SolcOutput, WorkerRequest, WorkerResponse } from './protocol.ts';

/** The subset of the Worker interface the client uses (injectable for tests). */
export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  terminate(): void;
  addEventListener(type: 'message', listener: (event: { data: WorkerResponse }) => void): void;
  addEventListener(type: 'error', listener: (event: { message?: string }) => void): void;
}

export type CompilerStatus =
  'uninitialized' | 'starting' | 'ready' | 'compiling' | 'replacing' | 'failed';

export type CompileErrorCode =
  'superseded' | 'cancelled' | 'compile-crash' | 'worker-error' | 'fatal' | 'disposed';

export class CompileError extends Error {
  readonly code: CompileErrorCode;

  constructor(code: CompileErrorCode, message: string) {
    super(message);
    this.name = 'CompileError';
    this.code = code;
  }
}

interface PendingJob {
  jobId: number;
  resolve: (output: SolcOutput) => void;
  reject: (error: CompileError) => void;
}

/**
 * Compiler lifecycle owner (plan section 9 state machine).
 *
 * One long-lived worker per generation; normal recompiles reuse it. Because
 * solc compiles synchronously inside the worker, cancellation terminates the
 * current generation and verifies a replacement before status returns to
 * ready. Results and errors are only accepted from the current generation and
 * current job, so a terminated generation can never leak stale output. One
 * unexpected crash earns one automatic replacement; a second consecutive
 * crash parks the client in `failed` until retry() is called explicitly.
 */
export class CompilerClient {
  #workerFactory: () => WorkerLike;
  #worker: WorkerLike | null = null;
  #status: CompilerStatus = 'uninitialized';
  #generation = 0;
  #workersCreated = 0;
  #jobCounter = 0;
  #currentJob: PendingJob | null = null;
  #readyWaiters: { resolve: (v: string) => void; reject: (e: CompileError) => void }[] = [];
  #longVersion: string | null = null;
  #autoReplacedOnce = false;
  #statusListeners = new Set<(status: CompilerStatus) => void>();

  constructor(workerFactory: () => WorkerLike) {
    this.#workerFactory = workerFactory;
  }

  get status(): CompilerStatus {
    return this.#status;
  }

  get longVersion(): string | null {
    return this.#longVersion;
  }

  /** How many workers were ever created; 1 means the generation was reused. */
  get workersCreated(): number {
    return this.#workersCreated;
  }

  /** True when no job promise is outstanding (no-orphan invariant for tests). */
  get hasPendingJob(): boolean {
    return this.#currentJob !== null;
  }

  onStatusChange(listener: (status: CompilerStatus) => void): () => void {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  }

  start(): Promise<string> {
    if (this.#status !== 'uninitialized') {
      return Promise.reject(new CompileError('worker-error', 'client already started'));
    }
    return this.#spawnWorker('starting');
  }

  compile(sourceUtf8: string): Promise<SolcOutput> {
    if (this.#status !== 'ready' && this.#status !== 'compiling') {
      return Promise.reject(
        new CompileError('worker-error', `compile requested while ${this.#status}`),
      );
    }
    if (this.#currentJob !== null) {
      this.#currentJob.reject(
        new CompileError('superseded', `job ${this.#currentJob.jobId} superseded`),
      );
      this.#currentJob = null;
    }
    this.#jobCounter += 1;
    const jobId = this.#jobCounter;
    this.#setStatus('compiling');
    return new Promise<SolcOutput>((resolve, reject) => {
      this.#currentJob = { jobId, resolve, reject };
      this.#worker?.postMessage({ kind: 'compile', jobId, sourceUtf8 });
    });
  }

  /**
   * Terminates the compiling generation (solc is synchronous in its worker,
   * so termination is the only cancellation) and verifies a replacement.
   * Resolves when the replacement is ready. A no-op unless compiling.
   */
  cancel(): Promise<string> | null {
    if (this.#status !== 'compiling') {
      return null;
    }
    this.#currentJob?.reject(
      new CompileError('cancelled', `job ${this.#currentJob.jobId} cancelled`),
    );
    this.#currentJob = null;
    this.#terminateWorker();
    return this.#spawnWorker('replacing');
  }

  /** Explicit user-controlled recovery after the client parked in `failed`. */
  retry(): Promise<string> {
    if (this.#status !== 'failed') {
      return Promise.reject(
        new CompileError('worker-error', `retry requested while ${this.#status}`),
      );
    }
    this.#autoReplacedOnce = false;
    return this.#spawnWorker('replacing');
  }

  dispose(): void {
    this.#terminateWorker();
    this.#setStatus('failed');
    this.#failOutstanding(new CompileError('disposed', 'client disposed'));
  }

  #spawnWorker(phase: 'starting' | 'replacing'): Promise<string> {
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
    return new Promise<string>((resolve, reject) => {
      this.#readyWaiters.push({ resolve, reject });
    });
  }

  #terminateWorker(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#generation += 1; // invalidate any late message from the old worker
  }

  #onMessage(message: WorkerResponse): void {
    switch (message.kind) {
      case 'ready': {
        this.#longVersion = message.longVersion;
        this.#setStatus('ready');
        const waiters = this.#readyWaiters;
        this.#readyWaiters = [];
        for (const waiter of waiters) waiter.resolve(message.longVersion);
        return;
      }
      case 'result': {
        if (this.#currentJob === null || message.jobId !== this.#currentJob.jobId) {
          return; // superseded or unknown job: ignored by design
        }
        const job = this.#currentJob;
        this.#currentJob = null;
        this.#autoReplacedOnce = false; // a healthy result re-arms auto-recovery
        this.#setStatus('ready');
        job.resolve(JSON.parse(message.outputJson) as SolcOutput);
        return;
      }
      case 'error': {
        if (this.#currentJob === null || message.jobId !== this.#currentJob.jobId) {
          return;
        }
        const job = this.#currentJob;
        this.#currentJob = null;
        this.#setStatus('ready');
        job.reject(new CompileError('compile-crash', message.message));
        return;
      }
      case 'fatal': {
        this.#terminateWorker();
        this.#setStatus('failed');
        this.#failOutstanding(new CompileError('fatal', `${message.code}: ${message.message}`));
        return;
      }
    }
  }

  #onWorkerCrash(message: string): void {
    this.#currentJob?.reject(new CompileError('worker-error', message));
    this.#currentJob = null;
    this.#terminateWorker();
    if (this.#autoReplacedOnce) {
      this.#setStatus('failed');
      this.#failOutstanding(new CompileError('worker-error', `repeated worker crash: ${message}`));
      return;
    }
    this.#autoReplacedOnce = true;
    void this.#spawnWorker('replacing').catch(() => {
      // Replacement failure already parked the client in `failed`.
    });
  }

  #failOutstanding(error: CompileError): void {
    const waiters = this.#readyWaiters;
    this.#readyWaiters = [];
    for (const waiter of waiters) waiter.reject(error);
    this.#currentJob?.reject(error);
    this.#currentJob = null;
  }

  #setStatus(status: CompilerStatus): void {
    this.#status = status;
    for (const listener of this.#statusListeners) listener(status);
  }
}

export function createCompilerClient(workerFactory: () => WorkerLike): CompilerClient {
  return new CompilerClient(workerFactory);
}
