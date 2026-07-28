/**
 * The v0.1 compiler worker (classic worker, bundled as iife). soljson is
 * loaded as a standalone asset via importScripts — the emscripten module does
 * not survive CJS-to-ESM bundling (cwrap is lost), and a separate asset keeps
 * exactly one compiler payload in the production bundle (ADR 0001).
 *
 * The exact version is verified before ready; there is deliberately no import
 * callback: solidity_compile receives null pointers.
 */
import soljsonUrl from 'solc/soljson.js?url';
import { SOLC_LONG_VERSION } from '@slotscope/domain';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';
import { buildStandardJsonInput } from './standard-json.ts';

interface EmscriptenModule {
  cwrap(
    name: string,
    returnType: string | null,
    argTypes: string[],
  ): (...args: (string | number)[]) => string;
}

interface WorkerScope {
  postMessage(message: WorkerResponse): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  importScripts(...urls: string[]): void;
  location: { href: string };
  Module?: EmscriptenModule;
}

const scope = self as unknown as WorkerScope;
const post = (message: WorkerResponse): void => scope.postMessage(message);

let compileStandardJson: ((input: string, cb: number, ctx: number) => string) | null = null;

try {
  scope.importScripts(new URL(soljsonUrl, scope.location.href).href);
  const soljson = scope.Module;
  if (soljson === undefined) {
    throw new Error('soljson did not register an emscripten Module global');
  }
  const version = soljson.cwrap('solidity_version', 'string', [])();
  if (version !== SOLC_LONG_VERSION) {
    post({
      kind: 'fatal',
      code: 'version-mismatch',
      message: `bundled solc reports "${version}", locked version is "${SOLC_LONG_VERSION}"`,
    });
  } else {
    compileStandardJson = soljson.cwrap('solidity_compile', 'string', [
      'string',
      'number',
      'number',
    ]) as (input: string, cb: number, ctx: number) => string;
    post({ kind: 'ready', longVersion: version });
  }
} catch (error) {
  post({ kind: 'fatal', code: 'init-failure', message: String(error) });
}

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.kind !== 'compile' || compileStandardJson === null) {
    return;
  }
  try {
    const usedSettings = request.settings;
    const input = JSON.stringify(buildStandardJsonInput(request.sourceUtf8, usedSettings));
    const outputJson = compileStandardJson(input, 0, 0);
    post(
      usedSettings === undefined
        ? { kind: 'result', jobId: request.jobId, outputJson }
        : { kind: 'result', jobId: request.jobId, outputJson, settings: usedSettings },
    );
  } catch (error) {
    post({ kind: 'error', jobId: request.jobId, code: 'compile-crash', message: String(error) });
  }
};
