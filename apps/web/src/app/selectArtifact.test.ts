import type { ContractArtifact } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { makeArtifact, makeCompilationResult as result } from '../testing/artifacts';
import { resolveSelection } from './selectArtifact';

function artifact(id: string, name: string, deployable: boolean): ContractArtifact {
  return makeArtifact({
    id,
    fullyQualifiedName: `Main.sol:${name}`,
    contractName: name,
    deployable,
  });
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
