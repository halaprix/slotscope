/**
 * The single locked v0.1 execution environment. Every compile in v0.1 uses
 * exactly these values; a runtime mismatch is a fatal initialization error.
 */
export const SOLC_LONG_VERSION = '0.8.36+commit.8a079791.Emscripten.clang';
export const EVM_VERSION = 'cancun';

export interface ExecutionEnvironment {
  readonly solcLongVersion: typeof SOLC_LONG_VERSION;
  readonly evmVersion: typeof EVM_VERSION;
  readonly optimizerEnabled: false;
  readonly viaIR: false;
}

export const EXECUTION_ENVIRONMENT: ExecutionEnvironment = Object.freeze({
  solcLongVersion: SOLC_LONG_VERSION,
  evmVersion: EVM_VERSION,
  optimizerEnabled: false,
  viaIR: false,
});
