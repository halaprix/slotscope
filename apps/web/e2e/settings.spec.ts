import { expect, test } from '@playwright/test';

const SOURCE =
  'pragma solidity 0.8.36;\ncontract S { uint256 internal a; function set(uint256 v) external { a = v + 1 + 2 + 3; } }';

test('optimizer and via-IR toggles recompile and echo honestly (V2)', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.locator('.cm-content').fill(SOURCE);
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.locator('dd', { hasText: 'optimizer off · via-IR off' })).toBeVisible({
    timeout: 60_000,
  });

  // Share is available for the default environment.
  await expect(page.getByRole('button', { name: 'Copy share link' })).toBeEnabled();

  const settings = page.locator('[data-testid="compile-settings"]');
  await settings.getByLabel('Optimizer', { exact: true }).check();
  await settings.getByLabel('via-IR', { exact: true }).check();
  await page.getByRole('button', { name: 'Compile' }).click();

  // The Target line echoes what the compiler ACTUALLY ran with.
  await expect(page.locator('dd', { hasText: 'optimizer on (200 runs) · via-IR on' })).toBeVisible({
    timeout: 60_000,
  });

  // Sharing non-default settings waits for schema v2 — honestly disabled.
  await expect(page.getByRole('button', { name: 'Copy share link' })).toBeDisabled();
  await expect(page.locator('.ss-share-note')).toContainText('schema v2');
});
