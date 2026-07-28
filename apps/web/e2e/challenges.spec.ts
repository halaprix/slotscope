import { expect, test } from '@playwright/test';

test('a challenge loads, validates the measured answer, and persists progress (V6)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });

  // The lower instrument panes (challenges included) appear with a result.
  await page.getByRole('button', { name: 'Compile' }).click();
  const pane = page.locator('[data-testid="challenges"]');
  await pane.waitFor({ timeout: 60_000 });
  await pane.getByRole('button', { name: 'Packed neighbours' }).click();
  await pane.getByRole('button', { name: 'Load challenge source' }).click();

  // Loading auto-compiles; the answer form appears once artifacts exist.
  const answer = page.locator('[data-testid="challenge-answer"]');
  await expect(answer).toBeVisible({ timeout: 60_000 });

  // A wrong answer is honestly wrong.
  await answer.fill('0');
  await pane.getByRole('button', { name: 'Check' }).click();
  await expect(page.locator('[data-testid="challenge-incorrect"]')).toBeVisible({
    timeout: 30_000,
  });

  // The derived answer (c lives in slot 1) — hex form accepted too.
  await answer.fill('0x1');
  await pane.getByRole('button', { name: 'Check' }).click();
  const correct = page.locator('[data-testid="challenge-correct"]');
  await expect(correct).toBeVisible({ timeout: 30_000 });
  await expect(correct).toContainText('c is 32 bytes');

  // Comprehension check records the mechanism.
  await correct.getByLabel(/needs 32 bytes/).check();
  await expect(page.locator('[data-testid="comprehension-result"]')).toContainText('Right');

  // Progress persists across reload.
  await page.reload();
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(
    page.locator('[data-testid="challenges"]').getByRole('button', { name: /Packed neighbours/ }),
  ).toContainText('✓', { timeout: 60_000 });
});
