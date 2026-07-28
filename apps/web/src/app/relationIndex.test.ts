import type { ContractArtifact, SourceAssemblyRelation } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { buildRelationIndex, innermostRangeAt } from './relationIndex';

function relation(
  instructionIndex: number,
  byteStart: number,
  byteLength: number,
  mapped = true,
): SourceAssemblyRelation {
  return {
    instructionIndex,
    mapped,
    byteStart,
    byteLength,
    fileIndex: mapped ? 0 : -1,
    jump: '-',
    modifierDepth: 0,
  };
}

function artifact(relations: SourceAssemblyRelation[]): ContractArtifact {
  return {
    id: 'a',
    fullyQualifiedName: 'Main.sol:A',
    contractName: 'A',
    deployable: true,
    deployedByteLength: 0,
    creationBytecodeHex: '',
    abi: [],
    instructions: relations.map((r) => ({
      index: r.instructionIndex,
      pc: r.instructionIndex,
      opcode: 'JUMPDEST',
      pushData: null,
    })),
    relations,
    storageLayout: null,
  };
}

describe('buildRelationIndex', () => {
  it('groups noncontiguous instructions sharing one exact range', () => {
    const index = buildRelationIndex(
      artifact([relation(0, 10, 5), relation(1, 0, 40), relation(2, 10, 5), relation(3, 10, 5)]),
    );
    expect(index.byRange.get('10:5')?.instructionIndexes).toEqual([0, 2, 3]);
    expect(index.byInstruction.get(2)?.byteStart).toBe(10);
  });

  it('excludes unmapped relations entirely', () => {
    const index = buildRelationIndex(artifact([relation(0, 10, 5), relation(1, 0, 0, false)]));
    expect(index.byInstruction.has(1)).toBe(false);
    expect(index.byRange.size).toBe(1);
  });
});

describe('innermostRangeAt', () => {
  const index = buildRelationIndex(
    artifact([relation(0, 0, 100), relation(1, 10, 20), relation(2, 12, 4)]),
  );

  it('selects the shortest containing range', () => {
    expect(innermostRangeAt(index, 13)?.byteLength).toBe(4);
    expect(innermostRangeAt(index, 11)?.byteLength).toBe(20);
    expect(innermostRangeAt(index, 50)?.byteLength).toBe(100);
  });

  it('returns null outside every range', () => {
    expect(innermostRangeAt(index, 100)).toBeNull();
  });

  it('treats range ends as exclusive', () => {
    expect(innermostRangeAt(index, 16)?.byteLength).toBe(20);
  });
});
