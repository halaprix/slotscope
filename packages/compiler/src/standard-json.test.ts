import { describe, expect, it } from 'vitest';
import { SOURCE_PATH, buildStandardJsonInput } from './standard-json.ts';

describe('fixed Standard JSON input', () => {
  it('matches the locked v0.1 input exactly (snapshot)', () => {
    expect(buildStandardJsonInput('contract A {}')).toEqual({
      language: 'Solidity',
      sources: {
        'Main.sol': { content: 'contract A {}' },
      },
      settings: {
        evmVersion: 'cancun',
        optimizer: { enabled: false },
        viaIR: false,
        outputSelection: {
          '*': {
            '*': [
              'abi',
              'storageLayout',
              'transientStorageLayout',
              'evm.bytecode.object',
              'evm.deployedBytecode.object',
              'evm.deployedBytecode.opcodes',
              'evm.deployedBytecode.sourceMap',
            ],
            '': ['ast'],
          },
        },
      },
    });
  });

  it('requests no ir, irOptimized, or Yul output and has no import surface', () => {
    const input = JSON.stringify(buildStandardJsonInput('contract A {}'));
    expect(input).not.toContain('"ir"');
    expect(input).not.toContain('irOptimized');
    expect(input).not.toContain('yul');
    expect(SOURCE_PATH).toBe('Main.sol');
  });
});

describe('settings-aware input (V2, ADR 0004)', () => {
  it('keeps the default input byte-identical to the locked v0.1 shape', () => {
    expect(JSON.stringify(buildStandardJsonInput('contract A {}'))).toBe(
      JSON.stringify(
        buildStandardJsonInput('contract A {}', {
          optimizerEnabled: false,
          optimizerRuns: 200,
          viaIR: false,
        }),
      ),
    );
    const settings = (
      buildStandardJsonInput('contract A {}') as { settings: { optimizer: object } }
    ).settings;
    // `runs` must be absent when the optimizer is off (golden surface).
    expect(settings.optimizer).toEqual({ enabled: false });
  });

  it('emits runs and viaIR honestly when requested', () => {
    const input = buildStandardJsonInput('contract A {}', {
      optimizerEnabled: true,
      optimizerRuns: 999,
      viaIR: true,
    }) as { settings: { optimizer: object; viaIR: boolean } };
    expect(input.settings.optimizer).toEqual({ enabled: true, runs: 999 });
    expect(input.settings.viaIR).toBe(true);
  });
});
