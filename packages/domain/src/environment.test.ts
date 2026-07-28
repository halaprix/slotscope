import { describe, expect, it } from 'vitest';
import { EVM_VERSION, EXECUTION_ENVIRONMENT, SOLC_LONG_VERSION } from './environment';

describe('execution environment lock', () => {
  it('pins the exact solc long version', () => {
    expect(SOLC_LONG_VERSION).toBe('0.8.36+commit.8a079791.Emscripten.clang');
  });

  it('pins the exact EVM revision', () => {
    expect(EVM_VERSION).toBe('cancun');
  });

  it('locks optimizer and viaIR off', () => {
    expect(EXECUTION_ENVIRONMENT.optimizerEnabled).toBe(false);
    expect(EXECUTION_ENVIRONMENT.viaIR).toBe(false);
  });

  it('is immutable', () => {
    expect(Object.isFrozen(EXECUTION_ENVIRONMENT)).toBe(true);
  });
});
