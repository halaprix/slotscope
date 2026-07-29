import { expect, test } from '@playwright/test';

const SOURCE =
  'pragma solidity 0.8.36;\ncontract E { event Set(address indexed who, uint256 value); uint256 internal a; function set(uint256 v) external { a = v; emit Set(msg.sender, v); } }';

test('emitted events decode in the panel and link to their step (V5)', async ({ page }) => {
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
  await page.getByLabel('set argument v (uint256)').fill('9');
  await page.getByRole('button', { name: 'Call', exact: true }).click();

  // The probe pane auto-enters Trace mode; events live behind their tab.
  await expect(page.locator('[data-testid="trace-pane"]')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('tab', { name: /Events · 1/ }).click();
  const panel = page.locator('[data-testid="events-panel"]');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Set(');
  await expect(panel).toContainText('value = 9');
  await expect(panel).toContainText('[indexed]');

  // The row jumps the trace cursor to the emitting LOG step.
  await panel.getByRole('button').first().click();
  await expect(page.locator('[data-testid="trace-cursor-facts"]')).toContainText('LOG');
});
