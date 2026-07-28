import { expect, test, type Page } from '@playwright/test';

async function compileAndDeploy(page: Page, source: string) {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.locator('.cm-content').fill(source);
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.locator('[data-exec-status]')).toHaveAttribute('data-exec-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(page.locator('[data-testid="deployed-address"]')).toBeVisible({ timeout: 60_000 });
}

const MAPPING_SOURCE =
  'pragma solidity 0.8.36;\ncontract M { mapping(uint256 => uint256) internal m; function set(uint256 k, uint256 v) external { m[k] = v; m[k] = v + 1; } }';

const STRING_SOURCE =
  'pragma solidity 0.8.36;\ncontract S { string internal s; function setShort() external { s = "hi"; } function setLong() external { s = "this string is definitely longer than 31 bytes!"; } }';

test('storage writes carry semantic labels, Exact chips, costs, and byte diffs (S4)', async ({
  page,
}) => {
  await compileAndDeploy(page, MAPPING_SOURCE);
  await page.getByLabel('set argument k (uint256)').fill('5');
  await page.getByLabel('set argument v (uint256)').fill('7');
  await page.getByRole('button', { name: 'Call', exact: true }).click();

  const observations = page.locator('[data-testid="trace-observations"]');
  await expect(observations).toBeVisible({ timeout: 60_000 });

  // Both writes resolve to the same mapping label with an Exact chip.
  await expect(observations.locator('.ss-status-pill.is-exact').first()).toHaveText('EXACT');
  await expect(observations.locator('.ss-obs-label').first()).toHaveText('m[5]');

  const rows = observations.locator('li.ss-obs');
  const firstWrite = rows.filter({ hasText: 'SSTORE' }).first();
  await firstWrite.locator('summary').click();
  await expect(firstWrite.locator('.ss-obs-cost')).toContainText('cold access surcharge');
  await expect(firstWrite.locator('[data-testid="keccak-flow"]')).toContainText(
    'declared slot of mapping m',
  );
  await expect(firstWrite.locator('[data-testid="byte-diff"]')).toContainText(
    'previous value unknown',
  );

  // The second write to the same slot diffs against the first (7 → 8).
  const secondWrite = rows.filter({ hasText: 'SSTORE' }).nth(1);
  await secondWrite.locator('summary').click();
  const diff = secondWrite.locator('[data-testid="byte-diff"]');
  await expect(diff.locator('.is-changed-old').first()).toHaveText('07');
  await expect(diff.locator('.is-changed-new').first()).toHaveText('08');
});

test('a string form flip shows the migration badge on the exact write (S4)', async ({ page }) => {
  await compileAndDeploy(page, STRING_SOURCE);
  const callFor = (name: string) =>
    page.locator('.ss-exec-fn').filter({ hasText: name }).getByRole('button', { name: 'Call' });
  await callFor('setShort').click();
  await expect(page.locator('[data-testid="trace-observations"]')).toBeVisible({
    timeout: 60_000,
  });

  // Second call migrates short → long in the same executor session.
  await callFor('setLong').click();
  const badge = page.locator('[data-testid="migration-badge"]');
  await expect(badge.first()).toContainText('in-slot → derived storage', { timeout: 60_000 });

  // Transient/long data slots are named; the flow explains the long form.
  await expect(page.locator('.ss-obs-label').filter({ hasText: 's (data slot 0)' })).toBeVisible();
});
