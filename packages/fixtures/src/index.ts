/** Fixture identity for the public fixture corpus (contracts/, expected/, manifests/). */

export const FIXTURE_NAMES = [
  'PackedInheritance',
  'BranchingSourceMap',
  'InvalidDiagnostic',
] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];
