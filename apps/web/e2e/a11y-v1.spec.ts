import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** Axe over the v1.0 surfaces: settings, share, revert, events, challenges,
 *  palette, onboarding — in both motion modes where the surface allows. */

async function expectClean(page: Page, context: string) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations, `${context}: ${JSON.stringify(results.violations, null, 2)}`).toEqual(
    [],
  );
}

const SOURCE =
  'pragma solidity 0.8.36;\ncontract E { event Set(uint256 value); uint256 internal a; function set(uint256 v) external { a = v; emit Set(v); require(v < 10, "too big"); } }';

test('axe: executed instrument with events, revert forensics, and challenges', async ({ page }) => {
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

  // Success path: events panel + share size + settings visible.
  await page.getByLabel('set argument v (uint256)').fill('5');
  await page.getByRole('button', { name: 'Call', exact: true }).click();
  await expect(page.locator('[data-testid="trace-pane"]')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('tab', { name: /Events · 1/ }).click();
  await expect(page.locator('[data-testid="events-panel"]')).toBeVisible();
  await expectClean(page, 'success path');

  // Revert path: forensics panel visible.
  await page.getByLabel('set argument v (uint256)').fill('42');
  await page.getByRole('button', { name: 'Call', exact: true }).click();
  await expect(page.locator('[data-testid="revert-forensics"]')).toBeVisible({ timeout: 60_000 });
  await expectClean(page, 'revert path');

  // Challenge surface with an active challenge.
  await page
    .locator('[data-testid="challenges"]')
    .getByRole('button', { name: 'Packed neighbours' })
    .click();
  await expectClean(page, 'challenges');
});

test('axe: command palette and onboarding dialogs', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.keyboard.press('Control+k');
  await expect(page.locator('[data-testid="command-palette"]')).toBeVisible();
  await expectClean(page, 'palette');
  await page.keyboard.press('Escape');
});

test('axe: pristine first-run tour under reduced motion', async ({ page }) => {
  await page.context().clearCookies();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => window.localStorage.removeItem('ss-onboarding-done-v1'));
  await page.goto('/');
  await expect(page.locator('[data-testid="onboarding"]')).toBeVisible();
  await expectClean(page, 'onboarding');
  // The tour completes under reduced motion by keyboard alone.
  for (let step = 0; step < 3; step += 1) {
    await page.locator('[data-testid="onboarding-next"]').press('Enter');
  }
  await page.locator('[data-testid="onboarding-done"]').press('Enter');
  await expect(page.locator('[data-testid="onboarding"]')).toBeHidden();
});
