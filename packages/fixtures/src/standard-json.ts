import { SOURCE_PATH, buildStandardJsonInput } from '@slotscope/compiler';

/** Every v0.1 compile presents the single source under this path. */
export const FIXTURE_SOURCE_PATH = SOURCE_PATH;

export const FIXTURE_NAMES = [
  'PackedInheritance',
  'BranchingSourceMap',
  'InvalidDiagnostic',
] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

/**
 * Fixture ground truth uses the runtime compiler's own Standard JSON builder,
 * so the tested input and the shipped input can never drift apart.
 */
export function buildFixtureStandardJson(sourceUtf8: string): object {
  return buildStandardJsonInput(sourceUtf8);
}
