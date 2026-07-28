/**
 * Token discipline gate: raw hex colors and rgba() literals may live only in
 * packages/ui/src/tokens.css. Everywhere else styling must reference the
 * design tokens (CONTRIBUTING: raw hex outside tokens.css is a review defect).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
const scanRoots = ['apps/web/src', 'packages/ui/src'];
const allowed = new Set(['packages/ui/src/tokens.css']);
const colorPattern = /#[0-9a-fA-F]{3,8}\b|rgba?\(/;

const offenders: string[] = [];

function scan(dir: string): void {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      scan(path);
      continue;
    }
    if (!/\.(css|tsx)$/.test(entry)) continue;
    const rel = relative(root, path);
    if (allowed.has(rel)) continue;
    const lines = readFileSync(path, 'utf8').split('\n');
    lines.forEach((line, index) => {
      // Only style-bearing lines: CSS property values or inline color strings.
      if (!/(?:color|background|border|shadow|fill|stroke|gradient)/i.test(line)) return;
      if (colorPattern.test(line)) offenders.push(`${rel}:${index + 1}: ${line.trim()}`);
    });
  }
}

for (const dir of scanRoots) scan(join(root, dir));

if (offenders.length > 0) {
  console.error('Raw color literals outside packages/ui/src/tokens.css:');
  for (const offender of offenders) console.error(`  ${offender}`);
  process.exit(1);
}
console.log('Token discipline: no raw color literals outside tokens.css.');
