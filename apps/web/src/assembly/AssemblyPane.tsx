import { useEffect, useRef } from 'react';
import type { ContractArtifact } from '@slotscope/domain';
import { INSTRUCTION_DISPLAY_LIMIT } from './limits';

export interface AssemblyPaneProps {
  artifact: ContractArtifact | null;
  /** Shown when there is no artifact to display. */
  unavailableReason: string;
  /** Instruction indexes related to the current source cursor/hover. */
  relatedIndexes: ReadonlySet<number>;
  /** Instruction under the trace cursor while scrubbing (X7). */
  traceIndex?: number | null;
  pinnedIndex: number | null;
  onHoverInstruction: (index: number | null) => void;
  onTogglePin: (index: number) => void;
}

function formatPc(pc: number): string {
  return `0x${pc.toString(16).padStart(4, '0')}`;
}

/**
 * Semantic instruction list for the selected deployable artifact. Rows are
 * real buttons: Tab reaches them, ArrowUp/ArrowDown move between them (focus
 * is equivalent to hover), Enter/Space pins, Escape clears (handled by the
 * app). Compiler-generated rows state "No Solidity source range" honestly.
 */
export function AssemblyPane({
  artifact,
  unavailableReason,
  relatedIndexes,
  traceIndex = null,
  pinnedIndex,
  onHoverInstruction,
  onTogglePin,
}: AssemblyPaneProps) {
  const listRef = useRef<HTMLOListElement | null>(null);

  // Follow the trace cursor; block:nearest keeps this an instant reposition,
  // never a smooth animation (reduced-motion equivalence holds).
  useEffect(() => {
    if (traceIndex === null) return;
    listRef.current
      ?.querySelector(`[data-instruction-index="${traceIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [traceIndex]);

  if (artifact === null || !artifact.deployable) {
    return (
      <section aria-label="Assembly">
        <h2>Assembly</h2>
        <p data-testid="assembly-unavailable">
          {artifact === null
            ? unavailableReason
            : `${artifact.fullyQualifiedName} has no deployed bytecode (abstract or interface); assembly is unavailable.`}
        </p>
      </section>
    );
  }

  const shown = artifact.instructions.slice(0, INSTRUCTION_DISPLAY_LIMIT);
  const truncated = artifact.instructions.length - shown.length;

  function moveFocus(from: number, delta: number) {
    const target = listRef.current?.querySelector<HTMLButtonElement>(
      `[data-instruction-index="${from + delta}"]`,
    );
    target?.focus();
  }

  return (
    <section aria-label="Assembly">
      <h2>Assembly</h2>
      <p>
        {artifact.fullyQualifiedName} — {artifact.instructions.length} deployed instructions
      </p>
      {truncated > 0 && (
        <p role="note" data-testid="assembly-truncated">
          Showing the first {INSTRUCTION_DISPLAY_LIMIT} instructions; {truncated} more are not
          displayed.
        </p>
      )}
      <ol data-testid="assembly-list" ref={listRef} onMouseLeave={() => onHoverInstruction(null)}>
        {shown.map((instruction) => {
          const relation = artifact.relations[instruction.index];
          const mappingText = relation?.mapped
            ? `source bytes ${relation.byteStart}–${relation.byteStart + relation.byteLength}`
            : 'No Solidity source range';
          const isPinned = pinnedIndex === instruction.index;
          const isRelated = relatedIndexes.has(instruction.index);
          const isTrace = traceIndex === instruction.index;
          return (
            <li key={instruction.index}>
              <button
                type="button"
                className={`ss-emphasis${isRelated ? ' is-related' : ''}${isPinned ? ' is-pinned' : ''}${isTrace ? ' is-trace' : ''}`}
                data-instruction-index={instruction.index}
                aria-pressed={isPinned}
                onMouseEnter={() => onHoverInstruction(instruction.index)}
                onFocus={() => onHoverInstruction(instruction.index)}
                onBlur={() => onHoverInstruction(null)}
                onClick={() => onTogglePin(instruction.index)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    moveFocus(instruction.index, 1);
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    moveFocus(instruction.index, -1);
                  }
                }}
                aria-label={`PC ${formatPc(instruction.pc)} ${instruction.opcode}${
                  instruction.pushData !== null ? ` 0x${instruction.pushData}` : ''
                }, ${mappingText}${isPinned ? ', pinned' : ''}`}
              >
                <span className="ss-addr">{formatPc(instruction.pc)}</span>
                <code className="ss-op">
                  {instruction.opcode}
                  {instruction.pushData !== null && (
                    <span className="ss-imm"> 0x{instruction.pushData}</span>
                  )}
                </code>
                <small className="ss-map">{mappingText}</small>
                {isPinned ? <strong className="ss-pinflag">◈ pinned</strong> : <span />}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
