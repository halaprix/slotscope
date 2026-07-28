/**
 * Production asset inventory gate (T03): exactly one compiler payload may
 * exist, inside the worker chunk, and the main entry must stay lean.
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const assetsDir = join(process.cwd(), 'apps/web/dist/assets');
const entries = readdirSync(assetsDir)
  .map((name) => ({ name, bytes: statSync(join(assetsDir, name)).size }))
  .sort((a, b) => b.bytes - a.bytes);

console.log('Production asset inventory:');
for (const entry of entries) {
  console.log(`  ${entry.name} ${(entry.bytes / 1024 / 1024).toFixed(2)} MB`);
}

const compilerPayloads = entries.filter((entry) => entry.bytes > 2 * 1024 * 1024);
const mainEntries = entries.filter(
  (entry) => entry.name.startsWith('index-') && entry.name.endsWith('.js'),
);

let failed = false;
if (compilerPayloads.length !== 1) {
  console.error(
    `FAIL: expected exactly one >2MB compiler payload, found ${compilerPayloads.length}`,
  );
  failed = true;
}
const mainEntry = mainEntries[0];
if (!mainEntry) {
  console.error('FAIL: no main entry chunk found');
  failed = true;
} else if (mainEntry.bytes > 1024 * 1024) {
  console.error(`FAIL: main entry ${mainEntry.name} exceeds 1MB — compiler payload duplicated?`);
  failed = true;
}
if (failed) process.exit(1);
console.log('Bundle check passed: one compiler payload, lean main entry.');
