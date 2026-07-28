/**
 * The v0.2 execution worker: one long-lived EthereumJS executor per worker
 * generation, so deployments persist across calls until reset or
 * cancellation-by-termination replaces the generation.
 */
import { EthereumJsExecutor } from './ethereumjs-adapter.ts';
import type { ExecutionWorkerRequest, ExecutionWorkerResponse } from './protocol.ts';

interface WorkerScope {
  postMessage(message: ExecutionWorkerResponse): void;
  onmessage: ((event: MessageEvent<ExecutionWorkerRequest>) => void) | null;
}

const scope = self as unknown as WorkerScope;
const post = (message: ExecutionWorkerResponse): void => scope.postMessage(message);

let executor: EthereumJsExecutor;
try {
  executor = new EthereumJsExecutor();
  post({ kind: 'ready' });
} catch (error) {
  post({ kind: 'fatal', code: 'init-failure', message: String(error) });
}

scope.onmessage = (event: MessageEvent<ExecutionWorkerRequest>) => {
  void handle(event.data);
};

async function handle(request: ExecutionWorkerRequest): Promise<void> {
  if (request.kind === 'reset') {
    executor = new EthereumJsExecutor();
    post({ kind: 'reset-done', jobId: request.jobId });
    return;
  }
  try {
    executor.onProgress = (stepCount) =>
      post({ kind: 'progress', jobId: request.jobId, stepCount });
    const options = { captureTrace: request.captureTrace };
    const result =
      request.mode === 'deploy'
        ? await executor.deploy({ creationBytecodeHex: request.payloadHex }, options)
        : await executor.call({ toHex: request.toHex ?? '', dataHex: request.payloadHex }, options);
    post({ kind: 'result', jobId: request.jobId, result });
  } catch (error) {
    post({ kind: 'error', jobId: request.jobId, code: 'execute-crash', message: String(error) });
  } finally {
    executor.onProgress = null;
  }
}
