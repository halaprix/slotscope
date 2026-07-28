import {
  WorkerLifecycleClient,
  type LifecycleStatus,
  type WorkerHandle,
} from '@slotscope/lifecycle';
import type { SolcOutput, WorkerRequest, WorkerResponse } from './protocol.ts';
import type { CompileSettings } from '@slotscope/domain';

/** The subset of the Worker interface the client uses (injectable for tests). */
export type WorkerLike = WorkerHandle<WorkerRequest, WorkerResponse>;

export type CompilerStatus = LifecycleStatus<'compiling'>;

export type CompileErrorCode =
  | 'superseded'
  | 'cancelled'
  | 'compile-crash'
  | 'worker-error'
  | 'fatal'
  | 'disposed'
  | 'settings-mismatch';

export class CompileError extends Error {
  readonly code: CompileErrorCode;

  constructor(code: CompileErrorCode, message: string) {
    super(message);
    this.name = 'CompileError';
    this.code = code;
  }
}

/**
 * Compiler lifecycle owner: the shared worker state machine (see
 * @slotscope/lifecycle for the rules) with the compile-specific protocol.
 * Normal recompiles reuse the ready worker; a replacement worker must verify
 * the exact solc long version before status returns to ready (fail closed).
 */
export class CompilerClient extends WorkerLifecycleClient<
  WorkerRequest,
  WorkerResponse,
  SolcOutput,
  string,
  'compiling'
> {
  #longVersion: string | null = null;

  constructor(workerFactory: () => WorkerLike) {
    super(workerFactory, 'compiling');
  }

  get longVersion(): string | null {
    return this.#longVersion;
  }

  compile(sourceUtf8: string, settings?: CompileSettings): Promise<SolcOutput> {
    return this.submitJob((jobId) => {
      this.#requestedSettings.set(jobId, settings);
      return settings === undefined
        ? { kind: 'compile', jobId, sourceUtf8 }
        : { kind: 'compile', jobId, sourceUtf8, settings };
    });
  }

  /** Requested settings per job, compared against the worker's echo. */
  #requestedSettings = new Map<number, CompileSettings | undefined>();

  static #settingsKey(settings: CompileSettings | undefined): string {
    return settings === undefined
      ? 'default'
      : `${settings.optimizerEnabled}:${settings.optimizerRuns}:${settings.viaIR}`;
  }

  protected makeError(code: string, message: string): Error {
    return new CompileError(code as CompileErrorCode, message);
  }

  protected handleMessage(message: WorkerResponse): void {
    switch (message.kind) {
      case 'ready':
        // A (re)started worker means prior generations' jobs are dead.
        this.#requestedSettings.clear();
        this.#longVersion = message.longVersion;
        this.markReady(message.longVersion);
        return;
      case 'result': {
        // ADR 0004: a mismatch between requested and echoed settings is a
        // fatal job error — the UI must never label the wrong environment.
        const requested = this.#requestedSettings.get(message.jobId);
        this.#requestedSettings.delete(message.jobId);
        if (
          CompilerClient.#settingsKey(requested) !== CompilerClient.#settingsKey(message.settings)
        ) {
          this.failJob(
            message.jobId,
            'settings-mismatch',
            'the worker compiled with different settings than requested',
          );
          return;
        }
        this.completeJob(message.jobId, JSON.parse(message.outputJson) as SolcOutput);
        return;
      }
      case 'error':
        this.#requestedSettings.delete(message.jobId);
        this.failJob(message.jobId, 'compile-crash', message.message);
        return;
      case 'fatal':
        // The worker is gone; every in-flight job's bookkeeping goes with it.
        this.#requestedSettings.clear();
        this.fatal(`${message.code}: ${message.message}`);
        return;
    }
  }
}

export function createCompilerClient(workerFactory: () => WorkerLike): CompilerClient {
  return new CompilerClient(workerFactory);
}
