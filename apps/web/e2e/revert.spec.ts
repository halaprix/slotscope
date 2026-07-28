import { expect, test } from '@playwright/test';

const SOURCE =
  'pragma solidity 0.8.36;\ncontract R { uint256 internal a; function boom(uint256 v) external { a = v; require(v < 10, "too big"); } }';

test('a reverting call shows decoded forensics and jumps to the reverting step (V4)', async ({
  page,
}) => {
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

  await page.getByLabel('boom argument v (uint256)').fill('42');
  await page.getByRole('button', { name: 'Call', exact: true }).click();

  const forensics = page.locator('[data-testid="revert-forensics"]');
  await expect(forensics).toBeVisible({ timeout: 60_000 });
  await expect(forensics.locator('.ss-revert-decoded')).toContainText('"too big"');
  await expect(forensics.locator('.ss-revert-origin')).toContainText('REVERT');

  await forensics.locator('[data-testid="jump-to-revert"]').click();
  await expect(page.locator('[data-testid="trace-cursor-facts"]')).toContainText('REVERT');
});
