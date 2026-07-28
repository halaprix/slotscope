/**
 * Test double for WorkerHandle, shared by every lifecycle-client suite.
 * Lives next to the machine it fakes so protocol packages stop redefining it.
 */
import type { WorkerHandle } from './index.ts';

export class FakeWorker<TRequest, TResponse> implements WorkerHandle<TRequest, TResponse> {
  requests: TRequest[] = [];
  terminated = false;
  #messageListeners: ((event: { data: TResponse }) => void)[] = [];
  #errorListeners: ((event: { message?: string }) => void)[] = [];

  postMessage(message: TRequest): void {
    this.requests.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  addEventListener(type: 'message', listener: (event: { data: TResponse }) => void): void;
  addEventListener(type: 'error', listener: (event: { message?: string }) => void): void;
  addEventListener(type: 'message' | 'error', listener: unknown): void {
    if (type === 'message') {
      this.#messageListeners.push(listener as (event: { data: TResponse }) => void);
    } else {
      this.#errorListeners.push(listener as (event: { message?: string }) => void);
    }
  }

  emit(message: TResponse): void {
    for (const listener of this.#messageListeners) listener({ data: message });
  }

  emitError(message: string): void {
    for (const listener of this.#errorListeners) listener({ message });
  }
}

/** Factory that records every worker it creates (for replacement assertions). */
export function fakeWorkerFactory<TRequest, TResponse>(): {
  workers: FakeWorker<TRequest, TResponse>[];
  create: () => FakeWorker<TRequest, TResponse>;
} {
  const workers: FakeWorker<TRequest, TResponse>[] = [];
  return {
    workers,
    create: () => {
      const worker = new FakeWorker<TRequest, TResponse>();
      workers.push(worker);
      return worker;
    },
  };
}
