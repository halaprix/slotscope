import { expect, test, type Page } from '@playwright/test';

async function compileFixture(page: Page) {
  await page.goto('/');
  await expect(page.locator('[role="status"]').first()).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Execute' })).toBeVisible({ timeout: 60_000 });
}

test('deploys locally and calls positionValue through the ABI form', async ({ page }) => {
  await compileFixture(page);

  await expect(page.locator('[data-exec-status]')).toHaveAttribute('data-exec-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Deploy locally' }).click();
  const address = page.locator('[data-testid="deployed-address"]');
  await expect(address).toHaveText(/^0x[0-9a-f]{40}$/, { timeout: 60_000 });

  await page.getByLabel('positionValue argument candidate (uint128)').fill('5');
  await page.getByRole('button', { name: 'Call', exact: true }).click();

  const outcome = page.locator('[data-testid="execution-outcome"]');
  await expect(outcome).toContainText('positionValue succeeded', { timeout: 60_000 });
  await expect(outcome).toContainText('uint256: 0'); // position.active is false
  await expect(outcome).toContainText('gas');
  await expect(outcome).toContainText('steps');
});

test('a bad argument is a typed form error, not a crash', async ({ page }) => {
  await compileFixture(page);
  await expect(page.locator('[data-exec-status]')).toHaveAttribute('data-exec-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(page.locator('[data-testid="deployed-address"]')).toBeVisible({ timeout: 60_000 });

  await page.getByLabel('positionValue argument candidate (uint128)').fill('not-a-number');
  await page.getByRole('button', { name: 'Call', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Execute' }).getByRole('alert')).toContainText(
    'not an integer',
  );
});

test('aborting a runaway execution leaves the executor reusable', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await expect(page.locator('[role="status"]').first()).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });

  await page
    .locator('.cm-content')
    .fill(
      'pragma solidity 0.8.36;\ncontract Spin { uint256 internal x; function spin() external pure { while (true) {} } }',
    );
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Execute' })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-exec-status]')).toHaveAttribute('data-exec-status', 'ready', {
    timeout: 60_000,
  });

  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(page.locator('[data-testid="deployed-address"]')).toBeVisible({ timeout: 60_000 });

  await page.getByRole('button', { name: 'Call', exact: true }).click();
  await expect(page.locator('[data-exec-status]')).toHaveAttribute(
    'data-exec-status',
    'executing',
    { timeout: 30_000 },
  );
  await page.getByRole('button', { name: 'Abort execution' }).click();

  // Replacement verified; deployment state was dropped by design.
  await expect(page.locator('[data-exec-status]')).toHaveAttribute('data-exec-status', 'ready', {
    timeout: 60_000,
  });
  await expect(page.locator('[data-testid="deployed-address"]')).toHaveCount(0);

  // The subsystem is reusable: deploy again on the fresh generation.
  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(page.locator('[data-testid="deployed-address"]')).toBeVisible({ timeout: 60_000 });
});

test('initialized storage values are visible immediately after deploy (constructor trace)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]').first()).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page
    .locator('.cm-content')
    .fill(
      'pragma solidity 0.8.36;\ncontract Init { uint256 public total = 42; bool public paused = true; uint256 public unset; }',
    );
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.locator('[data-exec-status]')).toHaveAttribute('data-exec-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(page.locator('[data-testid="deployed-address"]')).toBeVisible({ timeout: 60_000 });

  // No call has been made yet — this is purely the constructor's own writes.
  const runtime = page.getByRole('region', { name: 'Runtime storage' });
  await expect(runtime).toBeVisible({ timeout: 60_000 });
  await expect(runtime).toContainText('from the constructor');
  await expect(runtime).toContainText('total');
  await expect(runtime).toContainText('42');
  await expect(runtime).toContainText('paused');
  await expect(runtime).toContainText('true');
  // A zero-initialized variable needs no SSTORE (storage is zero by
  // default) — the constructor trace honestly has nothing to say about it.
  await expect(runtime).not.toContainText('unset');

  // The trace tab is available too, honestly labeled as the constructor.
  await page.getByRole('tab', { name: 'Trace' }).click();
  await expect(page.getByText('DEPLOY · constructor')).toBeVisible();
  await expect(page.locator('[data-testid="live-storage-strip"]')).toBeVisible();
});
