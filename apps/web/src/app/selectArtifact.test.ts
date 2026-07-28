import type { CompilationResult, ContractArtifact } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { resolveSelection } from './selectArtifact';

function artifact(id: string, name: string, deployable: boolean): ContractArtifact {
  return {
    id,
    fullyQualifiedName: `Main.sol:${name}`,
    contractName: name,
    deployable,
    deployedByteLength: 0,
    creationBytecodeHex: '',
    abi: [],
    instructions: [],
    relations: [],
    storageLayout: null,
  };
}

function result(artifacts: ContractArtifact[]): CompilationResult {
  return {
    jobId: 'test',
    environment: {
      solcLongVersion: '0.8.36+commit.8a079791.Emscripten.clang',
      evmVersion: 'cancun',
      optimizerEnabled: false,
      viaIR: false,
    },
    compilerLongVersion: '0.8.36+commit.8a079791.Emscripten.clang',
    source: { id: 0, path: 'Main.sol', utf8: '', sha256: '' },
    diagnostics: [],
    artifacts,
    declaringContracts: {},
    contractSpans: [],
  };
}

describe('resolveSelection', () => {
  const three = [
    artifact('a', 'BaseA', true),
    artifact('b', 'BaseB', true),
    artifact('c', 'Derived', true),
  ];

  it('defaults to the last deployable contract in source order', () => {
    expect(resolveSelection(result(three), null)?.contractName).toBe('Derived');
  });

  it('keeps a valid existing selection', () => {
    expect(resolveSelection(result(three), 'a')?.contractName).toBe('BaseA');
  });

  it('falls back when the previous selection no longer resolves', () => {
    expect(resolveSelection(result(three), 'gone')?.contractName).toBe('Derived');
  });

  it('skips non-deployable tail artifacts', () => {
    const artifacts = [artifact('a', 'A', true), artifact('b', 'Abstract', false)];
    expect(resolveSelection(result(artifacts), null)?.contractName).toBe('A');
  });

  it('returns null when nothing is deployable', () => {
    expect(resolveSelection(result([artifact('a', 'I', false)]), null)).toBeNull();
  });
});
