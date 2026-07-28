import { expect, test } from '@playwright/test';

test('the command palette opens with Ctrl+K and runs core actions by keyboard (V9)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });

  // Ctrl+Enter compiles from anywhere.
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('region', { name: 'Assembly' })).toContainText(
    'Main.sol:PackedInheritance',
    { timeout: 60_000 },
  );

  // Ctrl+K opens the palette; typing filters; Enter runs the first match.
  await page.keyboard.press('Control+k');
  const palette = page.locator('[data-testid="command-palette"]');
  await expect(palette).toBeVisible();
  await palette.getByLabel('Filter commands').fill('storage');
  await palette.getByLabel('Filter commands').press('Enter');
  await expect(palette).toBeHidden();
  const focusedLabel = await page.evaluate(
    () => document.activeElement?.getAttribute('aria-label') ?? null,
  );
  expect(focusedLabel).toBe('Storage');

  // Arrow keys walk the command list; Escape closes without running.
  await page.keyboard.press('Control+k');
  await expect(palette).toBeVisible();
  await palette.getByLabel('Filter commands').press('ArrowDown');
  const firstCommand = await page.evaluate(() => document.activeElement?.textContent ?? '');
  expect(firstCommand).toContain('Compile');
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
});
