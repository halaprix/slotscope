import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const fixtureSource = readFileSync(
  join(repoRoot, 'packages/fixtures/contracts/PackedInheritance.sol'),
  'utf8',
);

/**
 * Deterministically lengthened compile used only to open a cancellation
 * window (plan section 7: generated stress source, never semantic truth).
 */
function stressSource(contractCount: number): string {
  const contracts: string[] = ['// SPDX-License-Identifier: MIT', 'pragma solidity 0.8.36;'];
  for (let i = 0; i < contractCount; i += 1) {
    const functions: string[] = [];
    for (let j = 0; j < 8; j += 1) {
      functions.push(
        `function f${j}(uint256 x) public pure returns (uint256) { unchecked { return x * ${j + 2} + ${i + 1}; } }`,
      );
    }
    contracts.push(`contract Stress${i} { ${functions.join(' ')} }`);
  }
  return contracts.join('\n');
}

test('cancel during a long compile recovers to ready and compiles again', async ({ page }) => {
  await page.goto('/');
  const status = page.locator('[role="status"]');
  await expect(status).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });

  await page.locator('.cm-content').fill(stressSource(120));
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(status).toHaveAttribute('data-status', 'compiling');

  await page.getByRole('button', { name: 'Cancel' }).click();

  // Replacement worker must verify the exact version before ready reappears.
  await expect(status).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
  await expect(status).toHaveAttribute('data-generations', '2');
  await expect(status).toContainText('0.8.36+commit.8a079791.Emscripten.clang');

  // The compiler subsystem is reusable: the public fixture compiles after.
  await page.locator('.cm-content').fill(fixtureSource);
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('combobox', { name: 'Contract' })).toContainText(
    'Main.sol:PackedInheritance',
    { timeout: 60_000 },
  );
  await page.getByRole('button', { name: 'DIAG · 0' }).click();
  await expect(page.getByRole('region', { name: 'Diagnostics' })).toContainText('No diagnostics.');
});
