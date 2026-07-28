import { useMemo } from 'react';
import type { AssemblyInstruction, CompilationResult, ContractArtifact } from '@slotscope/domain';
import type { SourceHighlight } from '../editor/SourceEditor';
import { innermostRangeAt, type RelationIndex } from './relationIndex';

/** Owner-hue assignment: contracts cycle a/b/c in source order. */
export function useOwnerHues(result: CompilationResult | null): {
  ownerSuffixByContract: ReadonlyMap<string, string>;
  ownerSpans: { byteStart: number; byteLength: number; ownerSuffix: string }[];
} {
  const ownerSuffixByContract = useMemo(
    () =>
      new Map(
        (result?.contractSpans ?? []).map((span, index) => [
          span.name,
          ['a', 'b', 'c'][index % 3] ?? 'a',
        ]),
      ),
    [result],
  );

  const ownerSpans = useMemo(
    () =>
      (result?.contractSpans ?? []).map((span) => ({
        byteStart: span.byteStart,
        byteLength: span.byteLength,
        ownerSuffix: ownerSuffixByContract.get(span.name) ?? 'a',
      })),
    [result, ownerSuffixByContract],
  );

  return { ownerSuffixByContract, ownerSpans };
}

export interface RelationHighlights {
  /** Assembly instruction at the trace cursor's PC, if any. */
  traceInstruction: AssemblyInstruction | null;
  editorHighlights: SourceHighlight[];
  relatedIndexes: ReadonlySet<number>;
}

/**
 * Hover/pin/cursor/trace relation state → editor highlights and related
 * assembly rows. Pin takes precedence over hover; both are transient view
 * state and never mutate the compiled model.
 */
export function useRelationHighlights(args: {
  relationIndex: RelationIndex | null;
  selected: ContractArtifact | null;
  tracePc: number | null;
  cursorByte: number | null;
  hoverIndex: number | null;
  pinnedIndex: number | null;
}): RelationHighlights {
  const { relationIndex, selected, tracePc, cursorByte, hoverIndex, pinnedIndex } = args;
  return useMemo(() => {
    const traceInstruction =
      tracePc !== null && selected !== null
        ? (selected.instructions.find((instruction) => instruction.pc === tracePc) ?? null)
        : null;

    const editorHighlights: SourceHighlight[] = [];
    const relatedIndexes = new Set<number>();
    if (relationIndex !== null) {
      if (traceInstruction !== null) {
        const range = relationIndex.byInstruction.get(traceInstruction.index);
        if (range !== undefined) {
          editorHighlights.push({
            byteStart: range.byteStart,
            byteLength: range.byteLength,
            kind: 'hover',
          });
        }
      }
      if (cursorByte !== null) {
        const range = innermostRangeAt(relationIndex, cursorByte);
        if (range !== null) {
          for (const index of range.instructionIndexes) relatedIndexes.add(index);
        }
      }
      if (hoverIndex !== null) {
        const range = relationIndex.byInstruction.get(hoverIndex);
        if (range !== undefined) {
          editorHighlights.push({
            byteStart: range.byteStart,
            byteLength: range.byteLength,
            kind: 'hover',
          });
          for (const index of range.instructionIndexes) relatedIndexes.add(index);
        }
      }
      if (pinnedIndex !== null) {
        const range = relationIndex.byInstruction.get(pinnedIndex);
        if (range !== undefined) {
          editorHighlights.push({
            byteStart: range.byteStart,
            byteLength: range.byteLength,
            kind: 'pin',
          });
        }
      }
    }
    return { traceInstruction, editorHighlights, relatedIndexes };
  }, [relationIndex, selected, tracePc, cursorByte, hoverIndex, pinnedIndex]);
}
