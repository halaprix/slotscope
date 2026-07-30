import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const invalidSource = readFileSync(
  join(repoRoot, 'packages/fixtures/contracts/InvalidDiagnostic.sol'),
  'utf8',
);

async function waitReady(page: import('@playwright/test').Page) {
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
}

test('default selection is the last deployable contract and the selector drives assembly', async ({
  page,
}) => {
  await page.goto('/');
  await waitReady(page);
  await page.getByRole('button', { name: 'Compile' }).click();

  const assembly = page.getByRole('region', { name: 'Assembly' });
  await expect(assembly).toContainText('Main.sol:PackedInheritance', { timeout: 60_000 });

  const select = page.getByRole('combobox', { name: 'Contract' });
  await expect(select.locator('option')).toHaveCount(3);
  await select.selectOption({ label: 'Main.sol:BaseA' });
  await expect(assembly).toContainText('Main.sol:BaseA');
  await expect(assembly.locator('[data-instruction-index]').first()).toBeVisible();
});

test('editing then compiling replaces the result', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await page.locator('.cm-content').fill('pragma solidity 0.8.36;\ncontract Tiny { uint256 x; }');
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Assembly' })).toContainText('Main.sol:Tiny', {
    timeout: 60_000,
  });
});

test('editor lint markers agree with the diagnostics list and clear on edit', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await page.locator('.cm-content').fill(invalidSource);
  await page.getByRole('button', { name: 'Compile' }).click();

  await expect(page.getByRole('region', { name: 'Diagnostics' })).toContainText('error 9574', {
    timeout: 60_000,
  });
  await expect(page.locator('.cm-lint-marker-error')).toHaveCount(1);

  // Editing the source must not leave markers floating on text they no
  // longer describe.
  await page.locator('.cm-content').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  await expect(page.locator('.cm-lint-marker-error')).toHaveCount(0);
});

test('a compile error clears stale panes but the source stays editable', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Assembly' })).toContainText(
    'Main.sol:PackedInheritance',
    { timeout: 60_000 },
  );

  await page.locator('.cm-content').fill(invalidSource);
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Diagnostics' })).toContainText('error 9574', {
    timeout: 60_000,
  });
  // The previous successful assembly must not survive as if current.
  await expect(page.getByRole('region', { name: 'Assembly' })).not.toContainText(
    'deployed instructions',
  );
  await expect(page.locator('[data-testid="assembly-unavailable"]')).toBeVisible();

  // Source is still editable after the error.
  await page.locator('.cm-content').click();
  await page.keyboard.type('//');
  await expect(page.locator('.cm-content')).toContainText('//');
});

test('an abstract artifact is visibly unavailable, never empty-successful', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await page
    .locator('.cm-content')
    .fill(
      'pragma solidity 0.8.36;\ncontract C { uint256 x; }\nabstract contract Abs { function f() external virtual; }',
    );
  await page.getByRole('button', { name: 'Compile' }).click();

  const assembly = page.getByRole('region', { name: 'Assembly' });
  await expect(assembly).toContainText('Main.sol:C', { timeout: 60_000 });

  await page.getByRole('combobox', { name: 'Contract' }).selectOption({
    label: 'Main.sol:Abs (not deployable)',
  });
  await expect(page.locator('[data-testid="assembly-unavailable"]')).toContainText(
    'no deployed bytecode',
  );
});

test('a diagnostic tooltip is readable on the dark chassis and axe-clean', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await page.locator('.cm-content').fill(invalidSource);
  await page.getByRole('button', { name: 'Compile' }).click();

  const marker = page.locator('.cm-lint-marker-error');
  await expect(marker).toHaveCount(1, { timeout: 60_000 });
  await marker.hover();

  const tooltip = page.locator('.cm-tooltip-lint');
  await expect(tooltip).toBeVisible();
  // CodeMirror's own tooltip background is light (#f5f5f5). The instrument theme
  // must win, or the tooltip renders light text on a light surface.
  await expect(tooltip).toHaveCSS('background-color', 'rgb(35, 32, 32)');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});
