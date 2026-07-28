import type { CompilationResult, ContractArtifact } from '@slotscope/domain';

/**
 * Deterministic contract target policy (plan rule 10): a valid existing
 * selection wins; otherwise the LAST deployable contract in source order
 * (artifacts are already sorted by AST source position). If nothing is
 * deployable, there is no selection — diagnostics/layout stay available and
 * assembly shows a precise unavailable state.
 */
export function resolveSelection(
  result: CompilationResult,
  currentId: string | null,
): ContractArtifact | null {
  if (currentId !== null) {
    const existing = result.artifacts.find((artifact) => artifact.id === currentId);
    if (existing !== undefined) return existing;
  }
  for (let i = result.artifacts.length - 1; i >= 0; i -= 1) {
    const artifact = result.artifacts[i];
    if (artifact?.deployable) return artifact;
  }
  return null;
}
