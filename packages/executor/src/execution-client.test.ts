import type { ExecutionResult } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { ExecutionClient, type ExecutionWorkerLike } from './execution-client.ts';
import type { ExecutionWorkerRequest, ExecutionWorkerResponse } from './protocol.ts';

function fakeResult(overrides: Partial<ExecutionResult> = {}): ExecutionResult {
  return {
    success: true,
    returnDataHex: '',
    gasUsed: 21n,
    createdAddressHex: null,
    errorMessage: null,
    steps: [],
    trace: null,
    observations: null,
    ...overrides,
  };
}

class FakeWorker implements ExecutionWorkerLike {
  requests: ExecutionWorkerRequest[] = [];
  terminated = false;
  #messageListeners: ((event: { data: ExecutionWorkerResponse }) => void)[] = [];
  #errorListeners: ((event: { message?: string }) => void)[] = [];

  postMessage(message: ExecutionWorkerRequest): void {
    this.requests.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  addEventListener(type: 'message' | 'error', listener: (event: never) => void): void {
    if (type === 'message') {
      this.#messageListeners.push(listener as (event: { data: ExecutionWorkerResponse }) => void);
    } else {
      this.#errorListeners.push(listener as (event: { message?: string }) => void);
    }
  }

  emit(message: ExecutionWorkerResponse): void {
    for (const listener of this.#messageListeners) listener({ data: message });
  }

  emitError(message: string): void {
    for (const listener of this.#errorListeners) listener({ message });
  }
}

function factory(): { workers: FakeWorker[]; create: () => ExecutionWorkerLike } {
  const workers: FakeWorker[] = [];
  return {
    workers,
    create: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  };
}

async function readyClient(): Promise<{ client: ExecutionClient; workers: FakeWorker[] }> {
  const { workers, create } = factory();
  const client = new ExecutionClient(create);
  const ready = client.start();
  workers[0]!.emit({ kind: 'ready' });
  await ready;
  return { client, workers };
}

describe('ExecutionClient lifecycle (X3)', () => {
  it('resolves a deploy and forwards progress for the current job only', async () => {
    const { client, workers } = await readyClient();
    const progress: number[] = [];
    client.onProgress = (n) => progress.push(n);

    const job = client.execute({ mode: 'deploy', payloadHex: '60016000' });
    expect(workers[0]!.requests[0]).toMatchObject({ kind: 'execute', jobId: 1, mode: 'deploy' });
    workers[0]!.emit({ kind: 'progress', jobId: 1, stepCount: 4096 });
    workers[0]!.emit({ kind: 'progress', jobId: 99, stepCount: 8192 }); // stale job: ignored
    workers[0]!.emit({ kind: 'result', jobId: 1, result: fakeResult() });
    await expect(job).resolves.toMatchObject({ success: true });
    expect(progress).toEqual([4096]);
    expect(client.status).toBe('ready');
  });

  it('cancel during execution replaces the worker and the subsystem stays usable', async () => {
    const { client, workers } = await readyClient();
    const job = client.execute({ mode: 'deploy', payloadHex: 'ff' });
    const replacement = client.cancel();
    await expect(job).rejects.toMatchObject({ code: 'cancelled' });
    expect(workers[0]!.terminated).toBe(true);

    // A result racing the termination is discarded, never resurrected.
    workers[0]!.emit({ kind: 'result', jobId: 1, result: fakeResult() });
    expect(client.status).toBe('replacing');

    workers[1]!.emit({ kind: 'ready' });
    await replacement;
    const second = client.execute({ mode: 'deploy', payloadHex: '60' });
    workers[1]!.emit({ kind: 'result', jobId: 2, result: fakeResult() });
    await expect(second).resolves.toMatchObject({ success: true });
    expect(client.workersCreated).toBe(2);
    expect(client.hasPendingJob).toBe(false);
  });

  it('supersedes an in-flight job when a new one is issued', async () => {
    const { client, workers } = await readyClient();
    const first = client.execute({ mode: 'deploy', payloadHex: 'aa' });
    const second = client.execute({ mode: 'call', payloadHex: 'bb', toHex: 'cc'.repeat(20) });
    await expect(first).rejects.toMatchObject({ code: 'superseded' });
    workers[0]!.emit({ kind: 'result', jobId: 1, result: fakeResult() }); // stale: ignored
    workers[0]!.emit({ kind: 'result', jobId: 2, result: fakeResult({ gasUsed: 42n }) });
    await expect(second).resolves.toMatchObject({ gasUsed: 42n });
  });

  it('auto-replaces once after a crash, parks in failed on the second, recovers via retry', async () => {
    const { client, workers } = await readyClient();
    const first = client.execute({ mode: 'deploy', payloadHex: 'aa' });
    workers[0]!.emitError('crash one');
    await expect(first).rejects.toMatchObject({ code: 'worker-error' });
    expect(client.status).toBe('replacing');
    workers[1]!.emit({ kind: 'ready' });

    const second = client.execute({ mode: 'deploy', payloadHex: 'aa' });
    workers[1]!.emitError('crash two');
    await expect(second).rejects.toMatchObject({ code: 'worker-error' });
    expect(client.status).toBe('failed');
    expect(client.workersCreated).toBe(2);

    const retried = client.retry();
    workers[2]!.emit({ kind: 'ready' });
    await retried;
    expect(client.status).toBe('ready');
  });

  it('reports execute-crash errors without losing the worker', async () => {
    const { client, workers } = await readyClient();
    const job = client.execute({ mode: 'deploy', payloadHex: 'zz' });
    workers[0]!.emit({ kind: 'error', jobId: 1, code: 'execute-crash', message: 'bad hex' });
    await expect(job).rejects.toMatchObject({ code: 'execute-crash' });
    expect(client.status).toBe('ready');
    expect(client.workersCreated).toBe(1);
  });

  it('reset posts a reset request without disturbing status', async () => {
    const { client, workers } = await readyClient();
    client.reset();
    expect(workers[0]!.requests[0]).toMatchObject({ kind: 'reset' });
    workers[0]!.emit({ kind: 'reset-done', jobId: 1 });
    expect(client.status).toBe('ready');
  });
});
