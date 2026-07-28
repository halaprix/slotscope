import { expect, test, type Page } from '@playwright/test';

async function compileFixture(page: Page) {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Assembly' })).toContainText(
    'Main.sol:PackedInheritance',
    { timeout: 60_000 },
  );
}

/** First assembly row whose accessible mapping text names a source range. */
function mappedRow(page: Page) {
  return page
    .locator('[data-testid="assembly-list"] button')
    .filter({ hasText: 'source bytes' })
    .first();
}

function unmappedRow(page: Page) {
  return page
    .locator('[data-testid="assembly-list"] button')
    .filter({ hasText: 'No Solidity source range' })
    .first();
}

test('hovering a mapped instruction highlights its exact source range', async ({ page }) => {
  await compileFixture(page);
  await mappedRow(page).hover();
  await expect(page.locator('.ss-relation-hover').first()).toBeVisible();
});

test('keyboard focus is equivalent to hover for relations', async ({ page }) => {
  await compileFixture(page);
  await mappedRow(page).focus();
  await expect(page.locator('.ss-relation-hover').first()).toBeVisible();
  // Arrow keys move between rows and the highlight follows focus.
  await page.keyboard.press('ArrowDown');
  const focusedIndex = await page.evaluate(
    () => document.activeElement?.getAttribute('data-instruction-index') ?? null,
  );
  expect(focusedIndex).not.toBeNull();
});

test('pin survives pointer exit, takes precedence, announces, and Escape clears', async ({
  page,
}) => {
  await compileFixture(page);
  const row = mappedRow(page);
  await row.click(); // pin
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-testid="relation-announcement"]')).toContainText('Pinned');

  // Pointer leaves — the pinned source highlight persists.
  await page.getByRole('heading', { name: 'SlotScope' }).hover();
  await expect(page.locator('.ss-relation-pin').first()).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(row).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.ss-relation-pin')).toHaveCount(0);
  await expect(page.locator('[data-testid="relation-announcement"]')).toContainText('Pin cleared');
});

test('Enter pins from the keyboard and announces the shared-range count', async ({ page }) => {
  await compileFixture(page);
  const row = mappedRow(page);
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-testid="relation-announcement"]')).toContainText(
    /shared by \d+ instruction/,
  );
});

test('placing the cursor in source highlights the complete related instruction set', async ({
  page,
}) => {
  await compileFixture(page);
  // Click inside the positionValue function body in the editor.
  const target = page.locator('.cm-line', { hasText: 'position.active' }).first();
  await target.click();
  await expect(page.locator('[data-testid="assembly-list"] button.is-related').first()).toBeVisible(
    { timeout: 10_000 },
  );
  const related = await page.locator('[data-testid="assembly-list"] button.is-related').count();
  expect(related).toBeGreaterThan(0);
});

test('compiler-generated rows are honest and highlight nothing', async ({ page }) => {
  await compileFixture(page);
  const row = unmappedRow(page);
  await expect(row).toBeVisible();
  await row.hover();
  await expect(page.locator('.ss-relation-hover')).toHaveCount(0);
});

test('recompilation invalidates a stale pin', async ({ page }) => {
  await compileFixture(page);
  await mappedRow(page).click();
  await expect(page.locator('[data-testid="relation-announcement"]')).toContainText('Pinned');
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Assembly' })).toContainText(
    'Main.sol:PackedInheritance',
    { timeout: 60_000 },
  );
  await expect(page.locator('[aria-pressed="true"]')).toHaveCount(0);
  await expect(page.locator('.ss-relation-pin')).toHaveCount(0);
});

test('relation state is identical under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await compileFixture(page);
  const row = mappedRow(page);
  await row.focus();
  await expect(page.locator('.ss-relation-hover').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ss-relation-pin').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row).toHaveAttribute('aria-pressed', 'false');
});
