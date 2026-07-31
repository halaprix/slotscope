import { expect, test, type Page } from '@playwright/test';

async function callPositionValue(page: Page) {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Execute' })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-exec-status]')).toHaveAttribute('data-exec-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(page.locator('[data-testid="deployed-address"]')).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('positionValue argument candidate (uint128)').fill('5');
  await page.getByRole('button', { name: 'Call', exact: true }).click();
  await expect(page.locator('[data-testid="trace-pane"]')).toBeVisible({ timeout: 60_000 });
}

test('the trace pane shows machine state at the cursor (X5)', async ({ page }) => {
  await callPositionValue(page);
  await page.getByRole('tab', { name: 'State' }).click();

  const facts = page.locator('[data-testid="trace-cursor-facts"]');
  // Lands on the final step with the run-level return data visible.
  await expect(facts).toContainText('frame 0');
  await expect(page.locator('[data-testid="trace-io"]')).toContainText('Calldata (36 B)');
  await expect(page.locator('[data-testid="trace-io"]')).toContainText('0xbe4f7ab1');
  await expect(page.locator('[data-testid="trace-io"]')).toContainText('Return data');
  await expect(page.locator('[data-testid="trace-io"]')).toContainText('Storage writes (0)');

  // Scrub to step 0: the machine is pristine before the first instruction.
  await page.getByLabel('Trace cursor').fill('0');
  await expect(facts).toContainText('#0');
  await expect(facts).toContainText('PUSH1');
  await expect(page.locator('[data-testid="trace-stack"]')).toContainText('Stack (0)');
  await expect(page.locator('[data-testid="trace-memory"]')).toContainText('Memory (0 B)');
  await expect(page.locator('[data-testid="trace-io"]')).toContainText('shown at the final step');

  // A few steps in, the stack and memory have measured contents.
  await page.getByLabel('Trace cursor').fill('6');
  await expect(facts).toContainText('#6');
  const stackHeading = await page.locator('[data-testid="trace-stack"] h3').textContent();
  expect(stackHeading).toMatch(/Stack \([1-9]\d*\)/);

  // Regression: a full 32-byte word must stay inside its own pane, never
  // bleeding into Memory or Calldata beside it (missing `.ss-trace-panes`
  // selector scoping once let long hex words render unclipped).
  const stackPane = page.locator('[data-testid="trace-stack"]');
  const paneRight = (await stackPane.boundingBox())!.x + (await stackPane.boundingBox())!.width;
  const wordBox = await stackPane.locator('li code').first().boundingBox();
  expect(wordBox!.x + wordBox!.width).toBeLessThanOrEqual(paneRight + 1);
});

test('step modes navigate the timeline by keyboard (X6)', async ({ page }) => {
  await callPositionValue(page);
  const facts = page.locator('[data-testid="trace-cursor-facts"]');

  await page.getByRole('button', { name: 'Jump to start' }).click();
  await expect(facts).toContainText('#0');

  await page.getByRole('button', { name: 'Step in' }).click();
  await expect(facts).toContainText('#1');
  // Single-frame run: step over behaves exactly like step in.
  await page.getByRole('button', { name: 'Step over' }).click();
  await expect(facts).toContainText('#2');
  await page.getByRole('button', { name: 'Step back' }).click();
  await expect(facts).toContainText('#1');
  // Outer frame: step out runs to the end.
  await page.getByRole('button', { name: 'Step out' }).click();
  const last = await facts.textContent();

  // The scrubber itself is keyboard-native: arrows move the cursor.
  await page.getByRole('button', { name: 'Jump to start' }).click();
  await page.getByLabel('Trace cursor').focus();
  await page.keyboard.press('ArrowRight');
  await expect(facts).toContainText('#1');
  await page.keyboard.press('End');
  expect(await facts.textContent()).toBe(last);
});

test('scrubbing synchronizes assembly and source with the cursor (X7)', async ({ page }) => {
  await callPositionValue(page);

  await page.getByRole('button', { name: 'Jump to start' }).click();
  // Step 0 executes PC 0x0000 of the deployed code: the first assembly row.
  const traceRow = page.locator('[data-testid="assembly-list"] button.is-trace');
  await expect(traceRow).toHaveCount(1);
  await expect(traceRow).toHaveAttribute('data-instruction-index', '0');
  // Its source range is highlighted in the editor.
  await expect(page.locator('.ss-relation-hover').first()).toBeVisible();

  // Moving the cursor moves the highlight to the new PC's row.
  await page.getByRole('button', { name: 'Step in' }).click();
  await expect(traceRow).toHaveAttribute('data-instruction-index', '1');
});

test('storage observations show cold/warm and keccak provenance (X8)', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page
    .locator('.cm-content')
    .fill(
      'pragma solidity 0.8.36;\ncontract M { mapping(uint256 => uint256) internal m; function set(uint256 k, uint256 v) external { m[k] = v; m[k] = v + 1; } }',
    );
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.locator('[data-exec-status]')).toHaveAttribute('data-exec-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(page.locator('[data-testid="deployed-address"]')).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('set argument k (uint256)').fill('5');
  await page.getByLabel('set argument v (uint256)').fill('7');
  await page.getByRole('button', { name: 'Call', exact: true }).click();

  const observations = page.locator('[data-testid="trace-observations"]');
  await expect(observations).toBeVisible({ timeout: 60_000 });
  await expect(observations).toContainText('SSTORE cold');
  await expect(observations).toContainText('SSTORE warm');
  await expect(observations).toContainText('keccak(calldata[4] ‖ 0x0)');

  // Clicking an observation jumps the cursor to its step.
  await observations.getByRole('button').first().click();
  const facts = page.locator('[data-testid="trace-cursor-facts"]');
  await expect(facts).toContainText('SSTORE');
});

test('replayed state is consistent while scrubbing back and forth', async ({ page }) => {
  await callPositionValue(page);
  await page.getByRole('tab', { name: 'State' }).click();
  const facts = page.locator('[data-testid="trace-cursor-facts"]');

  await page.getByLabel('Trace cursor').fill('20');
  const at20 = await page.locator('[data-testid="trace-stack"]').textContent();
  await page.getByLabel('Trace cursor').fill('3');
  await page.getByLabel('Trace cursor').fill('20');
  const at20again = await page.locator('[data-testid="trace-stack"]').textContent();
  expect(at20again).toBe(at20);
  await expect(facts).toContainText('#20');
});
