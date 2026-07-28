import { fakeWorkerFactory } from '@slotscope/lifecycle/testing';
import { describe, expect, it } from 'vitest';
import { CompilerClient } from './client.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

const LONG_VERSION = '0.8.36+commit.8a079791.Emscripten.clang';

const factory = fakeWorkerFactory<WorkerRequest, WorkerResponse>;

describe('cancellation', () => {
  it('is a no-op before any job is dispatched', async () => {
    const { workers, create } = factory();
    const client = new CompilerClient(create);
    const ready = client.start();
    workers[0]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await ready;
    expect(client.cancel()).toBeNull();
    expect(client.status).toBe('ready');
    expect(client.workersCreated).toBe(1);
  });

  it('cancels a forced long compile, replaces the worker, and compiles again', async () => {
    const { workers, create } = factory();
    const client = new CompilerClient(create);
    const ready = client.start();
    workers[0]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await ready;

    const statuses: string[] = [];
    client.onStatusChange((status) => statuses.push(status));

    const job = client.compile('contract Long {}');
    const replacementReady = client.cancel();
    expect(replacementReady).not.toBeNull();
    await expect(job).rejects.toMatchObject({ code: 'cancelled' });
    expect(workers[0]?.terminated).toBe(true);
    expect(statuses).toContain('replacing');

    workers[1]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await expect(replacementReady).resolves.toBe(LONG_VERSION);
    expect(client.status).toBe('ready');

    const second = client.compile('contract A {}');
    workers[1]?.emit({ kind: 'result', jobId: 2, outputJson: '{"contracts":{}}' });
    await expect(second).resolves.toEqual({ contracts: {} });
    expect(client.workersCreated).toBe(2);
    expect(client.hasPendingJob).toBe(false);
  });

  it('ignores a result that races with cancellation (completion race)', async () => {
    const { workers, create } = factory();
    const client = new CompilerClient(create);
    const ready = client.start();
    workers[0]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await ready;

    const job = client.compile('contract Racer {}');
    const replacementReady = client.cancel();
    await expect(job).rejects.toMatchObject({ code: 'cancelled' });

    // The terminated generation finished just before termination landed; its
    // result must be discarded, not resurrected.
    workers[0]?.emit({ kind: 'result', jobId: 1, outputJson: '{"contracts":{"stale":{}}}' });
    expect(client.status).toBe('replacing');

    workers[1]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await replacementReady;
    const second = client.compile('contract Fresh {}');
    workers[1]?.emit({ kind: 'result', jobId: 2, outputJson: '{"contracts":{}}' });
    await expect(second).resolves.toEqual({ contracts: {} });
  });
});

describe('crash recovery', () => {
  it('replaces the worker once automatically after an unexpected crash', async () => {
    const { workers, create } = factory();
    const client = new CompilerClient(create);
    const ready = client.start();
    workers[0]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await ready;

    const job = client.compile('contract Boom {}');
    workers[0]?.emitError('OOM-like crash');
    await expect(job).rejects.toMatchObject({ code: 'worker-error' });
    expect(client.status).toBe('replacing');

    workers[1]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    expect(client.status).toBe('ready');
    const second = client.compile('contract A {}');
    workers[1]?.emit({ kind: 'result', jobId: 2, outputJson: '{"contracts":{}}' });
    await expect(second).resolves.toEqual({ contracts: {} });
    expect(client.workersCreated).toBe(2);
  });

  it('parks in failed after a second consecutive crash and does not loop', async () => {
    const { workers, create } = factory();
    const client = new CompilerClient(create);
    const ready = client.start();
    workers[0]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await ready;

    const first = client.compile('contract Boom {}');
    workers[0]?.emitError('crash one');
    await expect(first).rejects.toMatchObject({ code: 'worker-error' });
    workers[1]?.emit({ kind: 'ready', longVersion: LONG_VERSION });

    const second = client.compile('contract Boom {}');
    workers[1]?.emitError('crash two');
    await expect(second).rejects.toMatchObject({ code: 'worker-error' });

    expect(client.status).toBe('failed');
    expect(client.workersCreated).toBe(2); // no third automatic worker
    expect(client.hasPendingJob).toBe(false);
  });

  it('re-arms automatic recovery after a successful compile between crashes', async () => {
    const { workers, create } = factory();
    const client = new CompilerClient(create);
    const ready = client.start();
    workers[0]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await ready;

    const first = client.compile('contract Boom {}');
    workers[0]?.emitError('crash one');
    await expect(first).rejects.toMatchObject({ code: 'worker-error' });
    workers[1]?.emit({ kind: 'ready', longVersion: LONG_VERSION });

    const healthy = client.compile('contract A {}');
    workers[1]?.emit({ kind: 'result', jobId: 2, outputJson: '{"contracts":{}}' });
    await healthy;

    const third = client.compile('contract Boom {}');
    workers[1]?.emitError('crash after health');
    await expect(third).rejects.toMatchObject({ code: 'worker-error' });
    expect(client.status).toBe('replacing'); // recovered again, not failed
    expect(client.workersCreated).toBe(3);
  });

  it('recovers through explicit retry() after parking in failed', async () => {
    const { workers, create } = factory();
    const client = new CompilerClient(create);
    const ready = client.start();
    workers[0]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await ready;

    const first = client.compile('x');
    workers[0]?.emitError('crash one');
    await expect(first).rejects.toMatchObject({ code: 'worker-error' });
    workers[1]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    const second = client.compile('x');
    workers[1]?.emitError('crash two');
    await expect(second).rejects.toMatchObject({ code: 'worker-error' });
    expect(client.status).toBe('failed');

    const retried = client.retry();
    workers[2]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await expect(retried).resolves.toBe(LONG_VERSION);
    expect(client.status).toBe('ready');

    const healthy = client.compile('contract A {}');
    workers[2]?.emit({ kind: 'result', jobId: 3, outputJson: '{"contracts":{}}' });
    await expect(healthy).resolves.toEqual({ contracts: {} });
  });

  it('fails closed when the replacement worker reports a version mismatch', async () => {
    const { workers, create } = factory();
    const client = new CompilerClient(create);
    const ready = client.start();
    workers[0]?.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await ready;

    const job = client.compile('x');
    const replacement = client.cancel();
    await expect(job).rejects.toMatchObject({ code: 'cancelled' });
    workers[1]?.emit({ kind: 'fatal', code: 'version-mismatch', message: 'wrong solc' });
    await expect(replacement).rejects.toMatchObject({ code: 'fatal' });
    expect(client.status).toBe('failed');
    expect(client.hasPendingJob).toBe(false);
  });
});
