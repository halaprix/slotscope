/**
 * Browser-worker Solidity compilation for the locked v0.1 environment.
 * Normalization (T05) is layered on top of the raw output returned here.
 */
export {
  CompileError,
  CompilerClient,
  createCompilerClient,
  type CompilerStatus,
  type WorkerLike,
} from './client.ts';
export type { SolcDiagnostic, SolcOutput, WorkerRequest, WorkerResponse } from './protocol.ts';
export { SOURCE_PATH, buildStandardJsonInput } from './standard-json.ts';
