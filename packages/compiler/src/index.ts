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
export { BytecodeDecodeError, decodeInstructions } from './bytecode.ts';
export { NormalizationError, normalize } from './normalize.ts';
export type { SolcDiagnostic, SolcOutput, WorkerRequest, WorkerResponse } from './protocol.ts';
export { SourceMapDecodeError, decodeSourceMap, type SourceMapEntry } from './source-map.ts';
export { SOURCE_PATH, buildStandardJsonInput } from './standard-json.ts';
