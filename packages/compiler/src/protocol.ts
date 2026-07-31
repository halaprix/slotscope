/**
 * Concrete v0.1 worker protocol. This is an implementation detail of the
 * compiler subsystem, not a public adapter seam.
 */

import type { CompileSettings } from '@slotscope/domain';

export interface CompileRequest {
  kind: 'compile';
  jobId: number;
  sourceUtf8: string;
  /** Absent means the locked defaults (back-compat with v0.x callers). */
  settings?: CompileSettings;
}

export type WorkerRequest = CompileRequest;

export interface ReadyResponse {
  kind: 'ready';
  longVersion: string;
}

export interface ResultResponse {
  kind: 'result';
  jobId: number;
  /** Raw solc Standard JSON output, still serialized. */
  outputJson: string;
  /** Echo of the settings the worker ACTUALLY built the input with. */
  settings?: CompileSettings;
}

export interface JobErrorResponse {
  kind: 'error';
  jobId: number;
  code: 'compile-crash';
  message: string;
}

export interface FatalResponse {
  kind: 'fatal';
  code: 'version-mismatch' | 'init-failure';
  message: string;
}

export type WorkerResponse = ReadyResponse | ResultResponse | JobErrorResponse | FatalResponse;

/** Raw solc diagnostics as they appear in Standard JSON output. */
export interface SolcDiagnostic {
  severity: 'error' | 'warning' | 'info';
  errorCode?: string;
  message: string;
  formattedMessage?: string;
  sourceLocation?: { file: string; start: number; end: number };
}

/** Minimal typing of raw solc Standard JSON output used by v0.1. */
export interface SolcOutput {
  errors?: SolcDiagnostic[];
  sources?: Record<string, { id: number; ast?: unknown }>;
  contracts?: Record<
    string,
    Record<
      string,
      {
        abi?: unknown[];
        storageLayout?: unknown;
        transientStorageLayout?: unknown;
        evm?: {
          bytecode?: { object?: string };
          deployedBytecode?: { object?: string; opcodes?: string; sourceMap?: string };
        };
      }
    >
  >;
}
