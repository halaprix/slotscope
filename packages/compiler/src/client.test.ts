import { FakeWorker } from '@slotscope/lifecycle/testing';
import { describe, expect, it } from 'vitest';
import { CompileError, CompilerClient } from './client.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

type CompilerFakeWorker = FakeWorker<WorkerRequest, WorkerResponse>;

const LONG_VERSION = '0.8.36+commit.8a079791.Emscripten.clang';

function startedClient(): {
  client: CompilerClient;
  worker: CompilerFakeWorker;
  ready: Promise<string>;
} {
  const worker: CompilerFakeWorker = new FakeWorker();
  const client = new CompilerClient(() => worker);
  const ready = client.start();
  return { client, worker, ready };
}

describe('CompilerClient lifecycle', () => {
  it('resolves start() once the worker reports ready with the exact version', async () => {
    const { client, worker, ready } = startedClient();
    expect(client.status).toBe('starting');
    worker.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await expect(ready).resolves.toBe(LONG_VERSION);
    expect(client.status).toBe('ready');
    expect(client.workersCreated).toBe(1);
  });

  it('fails closed when the worker reports a version mismatch', async () => {
    const { client, worker, ready } = startedClient();
    worker.emit({ kind: 'fatal', code: 'version-mismatch', message: 'wrong solc' });
    await expect(ready).rejects.toMatchObject({ code: 'fatal' });
    expect(client.status).toBe('failed');
    expect(worker.terminated).toBe(true);
  });

  it('rejects compile before ready with a structured error', async () => {
    const { client } = startedClient();
    await expect(client.compile('contract A {}')).rejects.toBeInstanceOf(CompileError);
  });
});

describe('CompilerClient jobs', () => {
  it('resolves a compile with parsed output for the matching job', async () => {
    const { client, worker } = startedClient();
    worker.emit({ kind: 'ready', longVersion: LONG_VERSION });
    const result = client.compile('contract A {}');
    const request = worker.requests[0];
    expect(request).toMatchObject({ kind: 'compile', jobId: 1 });
    worker.emit({ kind: 'result', jobId: 1, outputJson: '{"contracts":{}}' });
    await expect(result).resolves.toEqual({ contracts: {} });
    expect(client.status).toBe('ready');
  });

  it('supersedes an in-flight job and ignores its late result', async () => {
    const { client, worker } = startedClient();
    worker.emit({ kind: 'ready', longVersion: LONG_VERSION });
    const first = client.compile('contract A {}');
    const second = client.compile('contract B {}');
    await expect(first).rejects.toMatchObject({ code: 'superseded' });
    worker.emit({ kind: 'result', jobId: 1, outputJson: '{"contracts":{"stale":{}}}' });
    expect(client.status).toBe('compiling');
    worker.emit({ kind: 'result', jobId: 2, outputJson: '{"contracts":{}}' });
    await expect(second).resolves.toEqual({ contracts: {} });
    expect(client.workersCreated).toBe(1);
  });

  it('rejects the matching job on a structured compile error', async () => {
    const { client, worker } = startedClient();
    worker.emit({ kind: 'ready', longVersion: LONG_VERSION });
    const result = client.compile('contract A {}');
    worker.emit({ kind: 'error', jobId: 1, code: 'compile-crash', message: 'boom' });
    await expect(result).rejects.toMatchObject({ code: 'compile-crash' });
    expect(client.status).toBe('ready');
  });

  it('fails pending work when the worker errors at the event level', async () => {
    const { client, worker } = startedClient();
    worker.emit({ kind: 'ready', longVersion: LONG_VERSION });
    const result = client.compile('contract A {}');
    worker.emitError('worker exploded');
    await expect(result).rejects.toMatchObject({ code: 'worker-error' });
    expect(client.status).toBe('failed');
  });
});

describe('settings echo (V13 review fix, ADR 0004)', () => {
  it('fails the job when the worker echoes different settings than requested', async () => {
    const { client, worker, ready } = startedClient();
    worker.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await ready;
    const settings = { optimizerEnabled: true, optimizerRuns: 200, viaIR: false };
    const job = client.compile('contract A {}', settings);
    const request = worker.requests[worker.requests.length - 1]!;
    // The worker claims it used the DEFAULTS — a silent settings drop.
    worker.emit({ kind: 'result', jobId: request.jobId, outputJson: '{}' });
    await expect(job).rejects.toMatchObject({ code: 'settings-mismatch' });
  });

  it('accepts a faithful echo', async () => {
    const { client, worker, ready } = startedClient();
    worker.emit({ kind: 'ready', longVersion: LONG_VERSION });
    await ready;
    const settings = { optimizerEnabled: true, optimizerRuns: 999, viaIR: true };
    const job = client.compile('contract A {}', settings);
    const request = worker.requests[worker.requests.length - 1]!;
    worker.emit({ kind: 'result', jobId: request.jobId, outputJson: '{}', settings });
    await expect(job).resolves.toEqual({});
  });
});
