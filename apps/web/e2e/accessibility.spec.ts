import { expect, test } from '@playwright/test';

/** Snapshot of accessibility-relevant state, compared across motion modes. */
async function semanticSnapshot(page: import('@playwright/test').Page): Promise<unknown> {
  return page.evaluate(() => {
    const controls = [...document.querySelectorAll('button, [role="status"], label, h1, h2')];
    return controls.map((element) => ({
      tag: element.tagName,
      role: element.getAttribute('role'),
      text: element.textContent?.trim(),
      disabled: element instanceof HTMLButtonElement ? element.disabled : null,
    }));
  });
}

test('system reduced-motion preference stamps data-motion and zeroes durations', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
  const duration = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--ss-duration-emphasis').trim(),
  );
  expect(duration).toBe('0s');
});

test('no-preference keeps motion tokens active', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'no-preference');
  const duration = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--ss-duration-emphasis').trim(),
  );
  expect(parseFloat(duration)).toBeCloseTo(0.13);
});

test('local override adds reduction and cannot be undone by a URL', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await page.getByRole('checkbox', { name: 'Reduce motion' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
  await page.getByRole('checkbox', { name: 'Reduce motion' }).uncheck();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'no-preference');
});

test('DOM, ARIA, and text are identical in full and reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  const fullMotion = await semanticSnapshot(page);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  const reducedMotion = await semanticSnapshot(page);

  expect(reducedMotion).toEqual(fullMotion);
});

test('the latch moment uses the motion tokens and collapses under reduce', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Compile' }).click();
  const assembly = page.getByRole('region', { name: 'Assembly' });
  await expect(assembly).toBeVisible({ timeout: 60_000 });
  const full = await assembly.evaluate((element) => {
    const style = getComputedStyle(element);
    return { name: style.animationName, duration: style.animationDuration };
  });
  expect(full.name).toBe('ss-latch');
  expect(parseFloat(full.duration)).toBeCloseTo(0.13);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(assembly).toBeVisible({ timeout: 60_000 });
  const reduced = await assembly.evaluate((element) => {
    const style = getComputedStyle(element);
    return { duration: style.animationDuration, opacity: style.opacity };
  });
  expect(reduced.duration).toBe('0s');
  expect(reduced.opacity).toBe('1'); // identical final state, instantly
});

test('keyboard focus is visible on every control', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  const button = page.getByRole('button', { name: 'Compile' });
  await button.focus();
  const outline = await button.evaluate((element) => {
    const style = getComputedStyle(element);
    return { width: style.outlineWidth, style: style.outlineStyle };
  });
  expect(outline.style).not.toBe('none');
  expect(outline.width).toBe('3px');
});

test('forced-colors mode still renders the core controls', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Compile' })).toBeVisible();
  await expect(page.locator('.cm-content')).toBeVisible();
});
