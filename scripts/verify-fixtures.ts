/**
 * Thin wrapper so the plan-level command `node scripts/verify-fixtures.ts`
 * works from the repository root. The implementation lives inside
 * packages/fixtures so bare workspace imports resolve.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const result = spawnSync(
  process.execPath,
  [join(repoRoot, 'packages/fixtures/scripts/verify-fixtures.ts'), ...process.argv.slice(2)],
  { stdio: 'inherit' },
);
process.exit(result.status ?? 1);
