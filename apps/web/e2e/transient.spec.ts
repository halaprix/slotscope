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

test('a transient write is named in the runtime write log, not left unresolved', async ({
  page,
}) => {
  // Regression: useExecutionSession must pass the transient layout into
  // resolveAccesses, or every tload/tstore stays unresolved in the real app
  // even though the semantics layer can name them.
  await compile(page, TRANSIENT_SOURCE);
  await page.getByRole('button', { name: 'Deploy locally' }).click();

  const runtime = page.getByRole('region', { name: 'Runtime storage' });
  await expect(runtime).toBeVisible({ timeout: 60_000 });
  await expect(runtime).toContainText('lock');
  await expect(runtime).toContainText('who');
  await expect(runtime).not.toContainText('unresolved slot');
});

test('a transient write is never given a persistent write from the same slot as its previous value', async ({
  page,
}) => {
  // Regression: previousValueHex must be keyed by address space, not slot
  // alone. `persistent = 1` then `lock = 9` write the same slot NUMBER (0) in
  // different spaces; lock's write must not inherit persistent's word as its
  // "previous" value — that would show as a false byte-diff instead of the
  // honest "first touch" state for transient slot 0's only access this run.
  await compile(page, TRANSIENT_SOURCE);
  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await page.getByRole('tab', { name: 'Trace' }).click();
  await page.getByRole('tab', { name: 'Accesses' }).click();

  const observations = page.locator('[data-testid="trace-observations"]');
  await expect(observations).toBeVisible({ timeout: 60_000 });
  const lockRow = observations.locator('li.ss-obs', { hasText: 'lock' }).first();
  await lockRow.getByText('why').click();
  await expect(lockRow.locator('[data-testid="byte-diff"]')).toContainText(
    'first touch in this trace',
  );
});
