import type { ContractArtifact } from '@slotscope/domain';

export interface RelationRange {
  readonly byteStart: number;
  readonly byteLength: number;
  /** Every instruction sharing exactly this source range (often noncontiguous). */
  readonly instructionIndexes: readonly number[];
}

export interface RelationIndex {
  /** rangeKey (`start:length`) → range group. */
  readonly byRange: ReadonlyMap<string, RelationRange>;
  /** instruction index → its range group (mapped instructions only). */
  readonly byInstruction: ReadonlyMap<number, RelationRange>;
}

/**
 * Derived purely from the immutable artifact relations: indexes by exact
 * source byte range and by instruction. Transient hover/focus state never
 * mutates the compiled model — it only reads these indexes.
 */
export function buildRelationIndex(artifact: ContractArtifact): RelationIndex {
  const byRange = new Map<
    string,
    { byteStart: number; byteLength: number; instructionIndexes: number[] }
  >();
  for (const relation of artifact.relations) {
    if (!relation.mapped) continue;
    const key = `${relation.byteStart}:${relation.byteLength}`;
    let group = byRange.get(key);
    if (group === undefined) {
      group = {
        byteStart: relation.byteStart,
        byteLength: relation.byteLength,
        instructionIndexes: [],
      };
      byRange.set(key, group);
    }
    group.instructionIndexes.push(relation.instructionIndex);
  }
  const byInstruction = new Map<number, RelationRange>();
  for (const group of byRange.values()) {
    for (const index of group.instructionIndexes) byInstruction.set(index, group);
  }
  return { byRange, byInstruction };
}

/**
 * The innermost (shortest) mapped range containing the byte position — the
 * range a cursor at that position most specifically refers to.
 */
export function innermostRangeAt(index: RelationIndex, bytePosition: number): RelationRange | null {
  let best: RelationRange | null = null;
  for (const group of index.byRange.values()) {
    if (bytePosition < group.byteStart || bytePosition >= group.byteStart + group.byteLength) {
      continue;
    }
    if (best === null || group.byteLength < best.byteLength) best = group;
  }
  return best;
}
