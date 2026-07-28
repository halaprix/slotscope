import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function compileFixture(page: Page) {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('grid', { name: 'Storage layout' })).toBeVisible({
    timeout: 60_000,
  });
}

test('renders the expected fixture labels and positions with declaring contracts', async ({
  page,
}) => {
  await compileFixture(page);
  const grid = page.getByRole('grid', { name: 'Storage layout' });

  // Every fact is in the accessible name: slot, byte range, path, type, owner.
  await expect(
    grid.getByRole('gridcell', {
      name: 'Slot 0, bytes 0–15: baseAValue, type uint128, declared in BaseA',
    }),
  ).toBeVisible();
  await expect(
    grid.getByRole('gridcell', {
      name: 'Slot 0, bytes 24–27: baseBCounter, type uint32, declared in BaseB',
    }),
  ).toBeVisible();
  await expect(
    grid.getByRole('gridcell', {
      name: 'Slot 1, bytes 16–23: position.openedAt, type uint64, declared in PackedInheritance',
    }),
  ).toBeVisible();
  await expect(
    grid.getByRole('gridcell', {
      name: 'Slot 3, bytes 0–15: checkpoints[2], type uint128, declared in PackedInheritance',
    }),
  ).toBeVisible();
  await expect(
    grid.getByRole('gridcell', {
      name: 'Slot 4, bytes 0–3: derivedTail, type uint32, declared in PackedInheritance',
    }),
  ).toBeVisible();

  await expect(page.locator('[data-testid="byte-direction-legend"]')).toContainText(
    'offset 0 is the least-significant (rightmost) byte',
  );
  await expect(page.locator('[data-testid="owner-legend"]')).toContainText('BaseA');
});

test('roving keyboard focus reaches every cell without redundant tab stops', async ({ page }) => {
  await compileFixture(page);
  const grid = page.getByRole('grid', { name: 'Storage layout' });

  // Exactly one tab stop inside the grid.
  expect(await grid.locator('[tabindex="0"]').count()).toBe(1);

  await grid.locator('[tabindex="0"]').focus();
  const details = page.locator('[data-testid="storage-details"]');
  await expect(details).toContainText('baseAValue');

  await page.keyboard.press('ArrowRight');
  await expect(details).toContainText('baseAStamp');
  await page.keyboard.press('ArrowDown');
  await expect(details).toContainText('Slot 1');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Home');
  await expect(details).toContainText('Slot 0, bytes 0–15');
  await page.keyboard.press('Enter');
  await expect(details).toContainText('baseAValue');

  // Still exactly one roving tab stop after navigation.
  expect(await grid.locator('[tabindex="0"]').count()).toBe(1);
});

test('remains usable at 200% zoom (1280 CSS px -> 640 px viewport)', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 800 });
  await compileFixture(page);
  // The grid scrolls internally; the page itself must not scroll sideways.
  const pageOverflow = await page.evaluate(() => {
    const el = document.scrollingElement;
    return el === null ? 0 : el.scrollWidth - el.clientWidth;
  });
  expect(pageOverflow).toBeLessThanOrEqual(1);
  const gridScrolls = await page.evaluate(() => {
    const grid = document.querySelector('.storage-grid');
    return grid !== null && grid.scrollWidth >= grid.clientWidth;
  });
  expect(gridScrolls).toBe(true);
});

test('axe scan passes in both motion modes', async ({ page }) => {
  await compileFixture(page);
  const full = await new AxeBuilder({ page }).analyze();
  expect(full.violations).toEqual([]);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await compileFixture(page);
  const reduced = await new AxeBuilder({ page }).analyze();
  expect(reduced.violations).toEqual([]);
});
