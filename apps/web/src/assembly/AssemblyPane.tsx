import type { ContractArtifact } from '@slotscope/domain';

/** Display guard: never materialize more rows than this (plan rule 13). */
export const INSTRUCTION_DISPLAY_LIMIT = 4096;

export interface AssemblyPaneProps {
  artifact: ContractArtifact | null;
  /** Shown when there is no artifact to display. */
  unavailableReason: string;
}

function formatPc(pc: number): string {
  return `0x${pc.toString(16).padStart(4, '0')}`;
}

/**
 * Semantic instruction list for the selected deployable artifact. Rows are
 * real buttons (keyboard-first); relation synchronization lands in T07.
 * Abstract/non-deployable artifacts render an explicit unavailable state,
 * never an empty successful listing.
 */
export function AssemblyPane({ artifact, unavailableReason }: AssemblyPaneProps) {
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
      <ol data-testid="assembly-list">
        {shown.map((instruction) => {
          const relation = artifact.relations[instruction.index];
          const mappingText = relation?.mapped
            ? `source bytes ${relation.byteStart}–${relation.byteStart + relation.byteLength}`
            : 'No Solidity source range';
          return (
            <li key={instruction.index}>
              <button
                type="button"
                data-instruction-index={instruction.index}
                aria-label={`PC ${formatPc(instruction.pc)} ${instruction.opcode}${
                  instruction.pushData !== null ? ` 0x${instruction.pushData}` : ''
                }, ${mappingText}`}
              >
                <code>
                  {formatPc(instruction.pc)} {instruction.opcode}
                  {instruction.pushData !== null ? ` 0x${instruction.pushData}` : ''}
                </code>{' '}
                <small>{mappingText}</small>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
