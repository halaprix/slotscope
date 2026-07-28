import { expect, test } from '@playwright/test';

// Pristine context: this spec alone opts out of the pre-dismissed state.
test.use({ storageState: { cookies: [], origins: [] } });

test('the first-run tour is keyboard-completable and never reappears (V8)', async ({ page }) => {
  await page.goto('/');
  const dialog = page.locator('[data-testid="onboarding"]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Everything runs locally');

  // Keyboard only: Tab to Next, Enter through all steps.
  for (let step = 0; step < 3; step += 1) {
    await dialog.locator('[data-testid="onboarding-next"]').press('Enter');
  }
  await expect(dialog).toContainText('Learn by measuring');
  await dialog.locator('[data-testid="onboarding-done"]').press('Enter');
  await expect(dialog).toBeHidden();

  // The empty-state hint guides the first action.
  await expect(page.locator('[data-testid="empty-hint"]')).toContainText('Compile');

  // Dismissal persists across reload.
  await page.reload();
  await expect(page.locator('[data-testid="onboarding"]')).toHaveCount(0);
});

test('Escape skips the tour and still persists dismissal (V8)', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="onboarding"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="onboarding"]')).toBeHidden();
  await page.reload();
  await expect(page.locator('[data-testid="onboarding"]')).toHaveCount(0);
});
