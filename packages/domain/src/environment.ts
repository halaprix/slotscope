/**
 * The locked default execution environment. The solc version is pinned for
 * the whole v1.x line; optimizer and viaIR became user settings in v1.0
 * (ADR 0004) with these values as the defaults. Goldens, fixtures, and
 * benchmarks always compile with the defaults; a runtime mismatch between
 * requested and echoed settings is a fatal job error.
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

/** User-selectable compile settings (ADR 0004). Version stays pinned. */
export interface CompileSettings {
  readonly optimizerEnabled: boolean;
  /** Meaningful only when the optimizer is enabled. */
  readonly optimizerRuns: number;
  readonly viaIR: boolean;
}

export const DEFAULT_COMPILE_SETTINGS: CompileSettings = Object.freeze({
  optimizerEnabled: false,
  optimizerRuns: 200,
  viaIR: false,
});

/** The environment a compile ACTUALLY ran with (honest echo, never coerced). */
export interface EnvironmentDescriptor {
  readonly solcLongVersion: string;
  readonly evmVersion: typeof EVM_VERSION;
  readonly optimizerEnabled: boolean;
  readonly optimizerRuns: number;
  readonly viaIR: boolean;
}

export function describeEnvironment(settings: CompileSettings): EnvironmentDescriptor {
  return {
    solcLongVersion: SOLC_LONG_VERSION,
    evmVersion: EVM_VERSION,
    optimizerEnabled: settings.optimizerEnabled,
    optimizerRuns: settings.optimizerRuns,
    viaIR: settings.viaIR,
  };
}
