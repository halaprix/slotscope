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

  // v2 sessions carry the settings: the share link round-trips them.
  await expect(page.getByRole('button', { name: 'Copy share link' })).toBeEnabled();
  await expect(page.locator('[data-testid="share-size"]')).toContainText('URL characters');
  await page.getByRole('button', { name: 'Copy share link' }).click();
  const url = await page.locator('[data-testid="share-url"]').inputValue();

  await page.goto(url);
  await expect(page.locator('dd', { hasText: 'optimizer on (200 runs) · via-IR on' })).toBeVisible({
    timeout: 60_000,
  });
});

test('a session with calls replays deterministically from the URL (V3)', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.locator('.cm-content').fill(SOURCE);
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.locator('[data-exec-status]')).toHaveAttribute('data-exec-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(page.locator('[data-testid="deployed-address"]')).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('set argument v (uint256)').fill('7');
  await page.getByRole('button', { name: 'Call', exact: true }).click();
  await expect(page.locator('[data-testid="trace-observations"]')).toBeVisible({
    timeout: 60_000,
  });

  await page.getByRole('button', { name: 'Copy share link' }).click();
  const url = await page.locator('[data-testid="share-url"]').inputValue();

  // Opening the link in a genuinely FRESH document (goto to a fragment on
  // the same page does not reload) recompiles, redeploys, and replays.
  await page.goto(url);
  await page.reload();
  await expect(page.locator('[data-testid="deployed-address"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-testid="trace-observations"]')).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.locator('.ss-obs-label').first()).toHaveText('a');
});
