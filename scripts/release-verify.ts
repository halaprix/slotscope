/**
 * Release evidence check (T14): every traceability row must have retained,
 * verifiable evidence. Runs the fast deterministic gates and asserts the
 * documentation/artifact set exists. Browser and benchmark evidence come
 * from their own required CI jobs.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
let failed = false;

function check(label: string, ok: boolean): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failed = true;
}

function run(label: string, command: string, args: string[]): void {
  const result = spawnSync(command, args, { cwd: root, stdio: 'pipe', encoding: 'utf8' });
  check(`${label} (${command} ${args.join(' ')})`, result.status === 0);
  if (result.status !== 0) {
    console.error(result.stdout.slice(-1000));
    console.error(result.stderr.slice(-1000));
  }
}

const requiredFiles = [
  'docs/architecture.md',
  'docs/contributing.md',
  'docs/limitations-v0.1.md',
  'docs/releases/v0.1.md',
  'docs/releases/v0.1-benchmark-baseline.json',
  'docs/releases/v0.1-benchmark-baseline.md',
  'docs/adr/0001-bundled-solc-worker.md',
  'docs/adr/0002-session-schema-v1.md',
  'docs/adr/0003-v0.2-architecture-freeze.md',
  'docs/releases/v0.2.md',
  'docs/releases/v0.2-trace-benchmark.md',
  'docs/releases/v0.5.md',
  'docs/adr/0004-v1.0-settings-sessions-challenges.md',
  'docs/releases/v1.0.md',
  'docs/releases/v1.0-lighthouse.md',
  'docs/limitations-v1.0.md',
  'packages/session/expected/session-v2-vector.json',
  'packages/fixtures/manifests/PackedInheritance.json',
  'packages/fixtures/manifests/BranchingSourceMap.json',
  'packages/fixtures/manifests/InvalidDiagnostic.json',
  'packages/fixtures/expected/PackedInheritance.extract.json',
  'packages/session/expected/session-v1-vector.json',
  '.github/workflows/ci.yml',
  '.github/workflows/benchmark.yml',
];
for (const file of requiredFiles) {
  check(`evidence file ${file}`, existsSync(join(root, file)));
}

run('exact dependency policy', 'node', ['scripts/check-dependency-policy.ts']);
run('design tokens only (no raw hex outside tokens.css)', 'node', [
  'scripts/check-token-discipline.ts',
]);
run('fixture goldens verify (no drift)', 'node', ['scripts/verify-fixtures.ts']);
run('production build', 'pnpm', ['build']);
run('single compiler payload', 'node', ['scripts/check-bundle.ts']);

if (failed) {
  console.error('release:verify FAILED');
  process.exit(1);
}
console.log('release:verify passed — evidence set complete.');
