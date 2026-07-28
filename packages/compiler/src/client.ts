import type { SolcOutput, WorkerRequest, WorkerResponse } from './protocol.ts';

/** The subset of the Worker interface the client uses (injectable for tests). */
export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  terminate(): void;
  addEventListener(type: 'message', listener: (event: { data: WorkerResponse }) => void): void;
  addEventListener(type: 'error', listener: (event: { message?: string }) => void): void;
}

export type CompilerStatus = 'uninitialized' | 'starting' | 'ready' | 'compiling' | 'failed';

export type CompileErrorCode =
  'superseded' | 'compile-crash' | 'worker-error' | 'fatal' | 'disposed';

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
 * Compiler lifecycle owner: one long-lived worker per generation, job IDs for
 * supersession, structured errors. Cancellation/replacement grows in T04; the
 * generation counter already exists so results can never cross generations.
 */
export class CompilerClient {
  #workerFactory: () => WorkerLike;
  #worker: WorkerLike | null = null;
  #status: CompilerStatus = 'uninitialized';
  #generation = 0;
  #workersCreated = 0;
  #jobCounter = 0;
  #currentJob: PendingJob | null = null;
  #readyResolve: ((longVersion: string) => void) | null = null;
  #readyReject: ((error: CompileError) => void) | null = null;
  #longVersion: string | null = null;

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

  start(): Promise<string> {
    if (this.#status !== 'uninitialized') {
      return Promise.reject(new CompileError('worker-error', 'client already started'));
    }
    this.#status = 'starting';
    this.#generation += 1;
    this.#workersCreated += 1;
    const generation = this.#generation;
    this.#worker = this.#workerFactory();
    this.#worker.addEventListener('message', (event) => {
      if (generation === this.#generation) this.#onMessage(event.data);
    });
    this.#worker.addEventListener('error', (event) => {
      if (generation === this.#generation)
        this.#onFatal('worker-error', event.message ?? 'worker error event');
    });
    return new Promise<string>((resolve, reject) => {
      this.#readyResolve = resolve;
      this.#readyReject = reject;
    });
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
    this.#status = 'compiling';
    return new Promise<SolcOutput>((resolve, reject) => {
      this.#currentJob = { jobId, resolve, reject };
      this.#worker?.postMessage({ kind: 'compile', jobId, sourceUtf8 });
    });
  }

  dispose(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#generation += 1;
    this.#status = 'failed';
    this.#currentJob?.reject(new CompileError('disposed', 'client disposed'));
    this.#currentJob = null;
    this.#readyReject?.(new CompileError('disposed', 'client disposed'));
    this.#readyResolve = null;
    this.#readyReject = null;
  }

  #onMessage(message: WorkerResponse): void {
    switch (message.kind) {
      case 'ready': {
        this.#longVersion = message.longVersion;
        this.#status = 'ready';
        this.#readyResolve?.(message.longVersion);
        this.#readyResolve = null;
        this.#readyReject = null;
        return;
      }
      case 'result': {
        if (this.#currentJob === null || message.jobId !== this.#currentJob.jobId) {
          return; // superseded or unknown job: ignored by design
        }
        const job = this.#currentJob;
        this.#currentJob = null;
        this.#status = 'ready';
        job.resolve(JSON.parse(message.outputJson) as SolcOutput);
        return;
      }
      case 'error': {
        if (this.#currentJob === null || message.jobId !== this.#currentJob.jobId) {
          return;
        }
        const job = this.#currentJob;
        this.#currentJob = null;
        this.#status = 'ready';
        job.reject(new CompileError('compile-crash', message.message));
        return;
      }
      case 'fatal': {
        this.#onFatal('fatal', `${message.code}: ${message.message}`);
        return;
      }
    }
  }

  #onFatal(code: 'fatal' | 'worker-error', message: string): void {
    this.#status = 'failed';
    this.#readyReject?.(new CompileError(code, message));
    this.#readyResolve = null;
    this.#readyReject = null;
    this.#currentJob?.reject(new CompileError(code, message));
    this.#currentJob = null;
    this.#worker?.terminate();
    this.#worker = null;
  }
}

export function createCompilerClient(workerFactory: () => WorkerLike): CompilerClient {
  return new CompilerClient(workerFactory);
}
