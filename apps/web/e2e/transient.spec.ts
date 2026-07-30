import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const TRANSIENT_SOURCE =
  'pragma solidity 0.8.36;\n' +
  'contract T {\n' +
  '  uint256 internal persistent;\n' +
  '  uint256 internal transient lock;\n' +
  '  address internal transient who;\n' +
  '  constructor() {\n' +
  '    persistent = 1;\n' +
  '    lock = 9;\n' +
  '    who = address(0x1234);\n' +
  '  }\n' +
  '}';

async function compile(page: Page, source: string) {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.locator('.cm-content').fill(source);
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('grid', { name: 'Storage layout' })).toBeVisible({ timeout: 60_000 });
}

test('the transient tab appears only when the contract declares transient variables', async ({
  page,
}) => {
  await compile(page, 'pragma solidity 0.8.36;\ncontract P { uint256 internal a; }');
  await expect(page.getByRole('tab', { name: 'Transient' })).toHaveCount(0);

  await compile(page, TRANSIENT_SOURCE);
  await expect(page.getByRole('tab', { name: 'Transient' })).toBeVisible();
});

test('transient slots are declared before a run and measured after, then marked discarded', async ({
  page,
}) => {
  await compile(page, TRANSIENT_SOURCE);
  await page.getByRole('tab', { name: 'Transient' }).click();

  const grid = page.getByRole('grid', { name: 'Storage layout' });
  // The declared layout is compiler truth even with nothing in it yet.
  await expect(grid.getByText('slot 0', { exact: true })).toBeVisible();
  await expect(grid.getByText('slot 1', { exact: true })).toBeVisible();
  await expect(grid).toContainText('lock');
  await expect(grid).toContainText('who');
  await expect(page.locator('[data-testid="transient-note"]')).toContainText(
    'empty outside a transaction',
  );

  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(page.locator('[data-testid="transient-note"]')).toContainText('discarded', {
    timeout: 60_000,
  });

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('the two address spaces stay separate: both have a slot 0', async ({ page }) => {
  await compile(page, TRANSIENT_SOURCE);

  // Persistent slot 0 is `persistent`; transient slot 0 is `lock`. Neither
  // grid may show the other's name.
  const grid = page.getByRole('grid', { name: 'Storage layout' });
  await expect(grid).toContainText('persistent');
  await expect(grid).not.toContainText('lock');

  await page.getByRole('tab', { name: 'Transient' }).click();
  await expect(grid).toContainText('lock');
  await expect(grid).not.toContainText('persistent');
});
