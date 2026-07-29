import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const invalidSource = readFileSync(
  join(repoRoot, 'packages/fixtures/contracts/InvalidDiagnostic.sol'),
  'utf8',
);

declare global {
  interface Window {
    __frameGaps: number[];
  }
}

test('compiles the public fixture twice with a responsive main thread', async ({ page }) => {
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== 'http://localhost:4173') externalRequests.push(request.url());
  });

  await page.goto('/');
  const status = page.locator('[role="status"]');
  await expect(status).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
  await expect(status).toContainText('0.8.36+commit.8a079791.Emscripten.clang');

  // Animation-frame heartbeat: the worker owns the compile, so frames must
  // keep flowing on the main thread while it runs.
  await page.evaluate(() => {
    window.__frameGaps = [];
    let last = performance.now();
    const loop = (now: number) => {
      window.__frameGaps.push(now - last);
      last = now;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });

  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('combobox', { name: 'Contract' })).toContainText(
    'Main.sol:PackedInheritance',
    { timeout: 60_000 },
  );
  // A clean compile keeps the diagnostics strip closed; opening it says so.
  await page.getByRole('button', { name: 'DIAG · 0' }).click();
  await expect(page.getByRole('region', { name: 'Diagnostics' })).toContainText('No diagnostics.');

  const maxGap = await page.evaluate(() => Math.max(...window.__frameGaps.slice(1)));
  expect(maxGap).toBeLessThan(500);

  // Second compile must reuse the same worker generation.
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('combobox', { name: 'Contract' })).toContainText(
    'Main.sol:PackedInheritance',
    { timeout: 60_000 },
  );
  await expect(status).toHaveAttribute('data-generations', '1');

  expect(externalRequests).toEqual([]);
});

test('compiles offline after load: the compiler is fully bundled', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Assembly' })).toContainText(
    'Main.sol:PackedInheritance',
    { timeout: 60_000 },
  );
  await context.setOffline(false);
});

test('invalid source returns solc diagnostics and no artifacts', async ({ page }) => {
  await page.goto('/');
  const status = page.locator('[role="status"]');
  await expect(status).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });

  await page.locator('.cm-content').fill(invalidSource);
  await page.getByRole('button', { name: 'Compile' }).click();

  // Errors auto-open the diagnostics strip; no artifacts means no picker.
  const diagnostics = page.getByRole('region', { name: 'Diagnostics' });
  await expect(diagnostics).toContainText('error 9574', { timeout: 60_000 });
  await expect(page.getByRole('combobox', { name: 'Contract' })).toHaveCount(0);
});
