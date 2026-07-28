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
