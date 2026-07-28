/**
 * Release gate: every direct dependency declaration in the workspace must be an
 * exact semver version or an internal workspace link. Ranges, tags, URLs, and
 * floating references are release-blocking (plan section 2, T01).
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const WORKSPACE_LINK = /^workspace:\*$/;

const root = process.cwd();

function workspaceManifests(): string[] {
  const manifests = [join(root, 'package.json')];
  for (const group of ['apps', 'packages']) {
    const groupDir = join(root, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifest = join(groupDir, entry.name, 'package.json');
      if (existsSync(manifest)) manifests.push(manifest);
    }
  }
  return manifests;
}

const violations: string[] = [];

for (const manifestPath of workspaceManifests()) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;

  for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const deps = manifest[section] as Record<string, string> | undefined;
    if (!deps) continue;
    for (const [name, spec] of Object.entries(deps)) {
      if (!EXACT_VERSION.test(spec) && !WORKSPACE_LINK.test(spec)) {
        violations.push(`${manifestPath}: ${section}.${name} = "${spec}" is not exact`);
      }
    }
  }

  if (manifestPath === join(root, 'package.json')) {
    const packageManager = manifest['packageManager'];
    if (packageManager !== 'pnpm@11.17.0') {
      violations.push(
        `${manifestPath}: packageManager must be pnpm@11.17.0, got "${String(packageManager)}"`,
      );
    }
    const engines = manifest['engines'] as Record<string, string> | undefined;
    if (engines?.['node'] !== '24.18.0') {
      violations.push(
        `${manifestPath}: engines.node must be 24.18.0, got "${String(engines?.['node'])}"`,
      );
    }
  }
}

if (violations.length > 0) {
  console.error('Dependency policy violations:');
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}

console.log('Dependency policy: all declarations are exact versions or workspace links.');
