/**
 * The one worker lifecycle state machine (plan section 9), shared by the
 * compiler and execution clients. Extracted in the pre-v0.5 KISS/DRY audit
 * once two shipped slices demanded it.
 *
 * Rules the base owns:
 * - Every request carries a monotonically increasing jobId; every worker has
 *   a generationId. Only a message matching the CURRENT pair may settle app
 *   state — a terminated generation can never leak a stale result, including
 *   in the completion race where a result lands just before termination.
 * - A cancelled job settles exactly once with a typed `cancelled` error;
 *   cancellation terminates the generation and verifies a replacement
 *   before status returns to ready.
 * - One unexpected crash earns one automatic replacement; a second
 *   consecutive crash parks the client in `failed` until an explicit retry.
 *   A healthy result re-arms automatic recovery.
 * - Submitting while a job is in flight supersedes the old job (typed
 *   `superseded`); disposal rejects everything outstanding (`disposed`).
 */

/** Structural worker surface (injectable for tests). */
export interface WorkerHandle<TRequest, TResponse> {
  postMessage(message: TRequest): void;
  terminate(): void;
  addEventListener(type: 'message', listener: (event: { data: TResponse }) => void): void;
  addEventListener(type: 'error', listener: (event: { message?: string }) => void): void;
}

export type LifecycleStatus<TBusy extends string> =
  'uninitialized' | 'starting' | 'ready' | TBusy | 'replacing' | 'failed';

/** Codes the base itself raises; subclasses add their own job-crash codes. */
export type LifecycleErrorCode = 'superseded' | 'cancelled' | 'worker-error' | 'fatal' | 'disposed';

interface PendingJob<TResult> {
  jobId: number;
  resolve: (result: TResult) => void;
  reject: (error: Error) => void;
}

export abstract class WorkerLifecycleClient<
  TRequest,
  TResponse,
  TResult,
  TReady,
  TBusy extends string,
> {
  readonly #workerFactory: () => WorkerHandle<TRequest, TResponse>;
  readonly #busyStatus: TBusy;
  #worker: WorkerHandle<TRequest, TResponse> | null = null;
  #status: LifecycleStatus<TBusy> = 'uninitialized';
  #generation = 0;
  #workersCreated = 0;
  #jobCounter = 0;
  #currentJob: PendingJob<TResult> | null = null;
  #readyWaiters: { resolve: (value: TReady) => void; reject: (error: Error) => void }[] = [];
  #autoReplacedOnce = false;
  #statusListeners = new Set<(status: LifecycleStatus<TBusy>) => void>();

  constructor(workerFactory: () => WorkerHandle<TRequest, TResponse>, busyStatus: TBusy) {
    this.#workerFactory = workerFactory;
    this.#busyStatus = busyStatus;
  }

  get status(): LifecycleStatus<TBusy> {
    return this.#status;
  }

  /** How many workers were ever created; 1 means the generation was reused. */
  get workersCreated(): number {
    return this.#workersCreated;
  }

  /** True when a job promise is outstanding (no-orphan invariant for tests). */
  get hasPendingJob(): boolean {
    return this.#currentJob !== null;
  }

  onStatusChange(listener: (status: LifecycleStatus<TBusy>) => void): () => void {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  }

  start(): Promise<TReady> {
    if (this.#status !== 'uninitialized') {
      return Promise.reject(this.makeError('worker-error', 'client already started'));
    }
    return this.#spawnWorker('starting');
  }

  /**
   * Terminates the busy generation (work is synchronous inside the worker,
   * so termination is the only cancellation) and verifies a replacement.
   * Subclass-specific worker state is lost by design. No-op unless busy.
   */
  cancel(): Promise<TReady> | null {
    if (this.#status !== this.#busyStatus) {
      return null;
    }
    this.#currentJob?.reject(
      this.makeError('cancelled', `job ${this.#currentJob.jobId} cancelled`),
    );
    this.#currentJob = null;
    this.#terminateWorker();
    return this.#spawnWorker('replacing');
  }

  /** Explicit user-controlled recovery after the client parked in `failed`. */
  retry(): Promise<TReady> {
    if (this.#status !== 'failed') {
      return Promise.reject(
        this.makeError('worker-error', `retry requested while ${this.#status}`),
      );
    }
    this.#autoReplacedOnce = false;
    return this.#spawnWorker('replacing');
  }

  dispose(): void {
    this.#terminateWorker();
    this.#setStatus('failed');
    this.#failOutstanding(this.makeError('disposed', 'client disposed'));
  }

  // ---- subclass surface -------------------------------------------------

  /** Wrap a lifecycle code (or a subclass job-crash code) in the client's error class. */
  protected abstract makeError(code: LifecycleErrorCode | string, message: string): Error;

  /** Dispatch one worker response using the protected helpers below. */
  protected abstract handleMessage(message: TResponse): void;

  /** Queue a job: supersedes any in-flight job, enters the busy status. */
  protected submitJob(buildRequest: (jobId: number) => TRequest): Promise<TResult> {
    if (this.#status !== 'ready' && this.#status !== this.#busyStatus) {
      return Promise.reject(this.makeError('worker-error', `job requested while ${this.#status}`));
    }
    if (this.#currentJob !== null) {
      this.#currentJob.reject(
        this.makeError('superseded', `job ${this.#currentJob.jobId} superseded`),
      );
      this.#currentJob = null;
    }
    const jobId = this.takeJobId();
    this.#setStatus(this.#busyStatus);
    return new Promise<TResult>((resolve, reject) => {
      this.#currentJob = { jobId, resolve, reject };
      this.#worker?.postMessage(buildRequest(jobId));
    });
  }

  /** Fire-and-forget message to the current worker (e.g. reset). */
  protected postMessage(message: TRequest): void {
    this.#worker?.postMessage(message);
  }

  protected takeJobId(): number {
    this.#jobCounter += 1;
    return this.#jobCounter;
  }

  protected isCurrentJob(jobId: number): boolean {
    return this.#currentJob !== null && this.#currentJob.jobId === jobId;
  }

  protected markReady(value: TReady): void {
    this.#setStatus('ready');
    const waiters = this.#readyWaiters;
    this.#readyWaiters = [];
    for (const waiter of waiters) waiter.resolve(value);
  }

  /** Settle the matching job; a stale/superseded jobId is ignored by design. */
  protected completeJob(jobId: number, result: TResult): void {
    if (!this.isCurrentJob(jobId)) return;
    const job = this.#currentJob!;
    this.#currentJob = null;
    this.#autoReplacedOnce = false; // a healthy result re-arms auto-recovery
    this.#setStatus('ready');
    job.resolve(result);
  }

  /** Reject the matching job with a subclass job-crash code; worker survives. */
  protected failJob(jobId: number, code: string, message: string): void {
    if (!this.isCurrentJob(jobId)) return;
    const job = this.#currentJob!;
    this.#currentJob = null;
    this.#setStatus('ready');
    job.reject(this.makeError(code, message));
  }

  /** Unrecoverable worker report (e.g. version mismatch): park in failed. */
  protected fatal(message: string): void {
    this.#terminateWorker();
    this.#setStatus('failed');
    this.#failOutstanding(this.makeError('fatal', message));
  }

  // ---- internals ---------------------------------------------------------

  #spawnWorker(phase: 'starting' | 'replacing'): Promise<TReady> {
    this.#setStatus(phase);
    this.#generation += 1;
    this.#workersCreated += 1;
    const generation = this.#generation;
    this.#worker = this.#workerFactory();
    this.#worker.addEventListener('message', (event) => {
      if (generation === this.#generation) this.handleMessage(event.data);
    });
    this.#worker.addEventListener('error', (event) => {
      if (generation === this.#generation)
        this.#onWorkerCrash(event.message ?? 'worker error event');
    });
    return new Promise<TReady>((resolve, reject) => {
      this.#readyWaiters.push({ resolve, reject });
    });
  }

  #terminateWorker(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#generation += 1; // invalidate any late message from the old worker
  }

  #onWorkerCrash(message: string): void {
    this.#currentJob?.reject(this.makeError('worker-error', message));
    this.#currentJob = null;
    this.#terminateWorker();
    if (this.#autoReplacedOnce) {
      this.#setStatus('failed');
      this.#failOutstanding(this.makeError('worker-error', `repeated worker crash: ${message}`));
      return;
    }
    this.#autoReplacedOnce = true;
    void this.#spawnWorker('replacing').catch(() => {
      // Replacement failure already parked the client in `failed`.
    });
  }

  #failOutstanding(error: Error): void {
    const waiters = this.#readyWaiters;
    this.#readyWaiters = [];
    for (const waiter of waiters) waiter.reject(error);
    this.#currentJob?.reject(error);
    this.#currentJob = null;
  }

  #setStatus(status: LifecycleStatus<TBusy>): void {
    this.#status = status;
    for (const listener of this.#statusListeners) listener(status);
  }
}
