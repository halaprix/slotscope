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

  // Exactly one roving tab stop among the gridcells (slot-pin buttons in the
  // rail are separate, one per slot — never 32× per-byte stops).
  expect(await grid.locator('[role="gridcell"][tabindex="0"]').count()).toBe(1);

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
  expect(await grid.locator('[role="gridcell"][tabindex="0"]').count()).toBe(1);
});

test('slot pins toggle by keyboard with aria-pressed and a visible row state', async ({ page }) => {
  await compileFixture(page);
  const pin = page.getByRole('button', { name: 'Pin slot 0' });
  await pin.focus();
  await page.keyboard.press('Enter');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(pin).toHaveText('PINNED');
  await expect(page.locator('.storage-row.is-slot-pinned')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.storage-row.is-slot-pinned')).toHaveCount(0);
});

test('the byte ruler renders 31 to 0 with the LSB emphasized', async ({ page }) => {
  await compileFixture(page);
  const ticks = page.locator('.storage-ruler .ruler-tick');
  await expect(ticks).toHaveCount(32);
  await expect(ticks.first()).toHaveText('31');
  await expect(ticks.last()).toHaveText('0');
  await expect(page.locator('.ruler-tick.is-lsb')).toHaveText('0');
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

test('every reserved reference slot gets its own row, with no skipped slot', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page
    .locator('.cm-content')
    .fill(
      'pragma solidity 0.8.36;\ncontract M {\n  uint256 a;\n  mapping(address => uint256) internal balances;\n  uint256 b;\n  uint256[] internal history;\n  string internal note;\n}',
    );
  await page.getByRole('button', { name: 'Compile' }).click();
  const grid = page.getByRole('grid', { name: 'Storage layout' });
  await expect(grid).toBeVisible({ timeout: 60_000 });

  // Slots 0..4 are all present: nothing is skipped.
  for (const slot of [0, 1, 2, 3, 4]) {
    await expect(grid.getByText(`slot ${slot}`, { exact: true })).toBeVisible();
  }

  const reserved = grid.locator('[data-testid="storage-reference"]');
  await expect(reserved).toHaveCount(3);
  await expect(reserved.nth(0)).toHaveAttribute('aria-label', /balances.*reserved base slot/);
  await expect(reserved.nth(0)).toContainText('RESERVED · mapping');
  await expect(reserved.nth(1)).toContainText('LENGTH · array');
  await expect(reserved.nth(2)).toContainText('note');

  // The old prose list is gone; the rows carry the teaching copy now.
  await expect(page.locator('[data-testid="collapsed-spans"]')).toHaveCount(0);
  await expect(grid).toContainText('keccak-derived slots that exist only at runtime');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('a reserved slot shows the value the constructor put in it', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page
    .locator('.cm-content')
    .fill(
      'pragma solidity 0.8.36;\ncontract M {\n  uint256[] internal history;\n  string internal note;\n  constructor() {\n    history.push(7);\n    note = "hi";\n  }\n}',
    );
  await page.getByRole('button', { name: 'Compile' }).click();
  const grid = page.getByRole('grid', { name: 'Storage layout' });
  await expect(grid).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Deploy locally' }).click();

  const reserved = grid.locator('[data-testid="storage-reference"]');
  await expect(reserved.nth(0)).toContainText('length = 1', { timeout: 60_000 });
  await expect(reserved.nth(1)).toContainText('"hi"');

  // A single push touches two slots (the length it rewrites, plus the new
  // element) but names only one derived entry — the length slot is the
  // reserved slot itself, not a derived one, and must not be double-counted.
  const historyRecord = grid
    .locator('[data-testid="storage-record"]')
    .filter({ hasText: 'history' });
  await expect(historyRecord).toContainText('1 entry seen');
  await expect(historyRecord).not.toContainText('2 entries seen');
});

test('the default source shows its reserved slots, then their values on deploy', async ({
  page,
}) => {
  await compileFixture(page);
  const grid = page.getByRole('grid', { name: 'Storage layout' });

  // Slots 0..4 keep their existing meaning; 5..7 are the new reference heads.
  const reserved = grid.locator('[data-testid="storage-reference"]');
  await expect(reserved).toHaveCount(3);
  await expect(reserved.nth(0)).toContainText('balances');
  await expect(reserved.nth(0)).toContainText('RESERVED · mapping');
  await expect(reserved.nth(1)).toContainText('history');
  await expect(reserved.nth(2)).toContainText('note');
  await expect(grid.getByText('slot 7', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(reserved.nth(1)).toContainText('length = 1', { timeout: 60_000 });
  await expect(reserved.nth(2)).toContainText('"slotscope"');
  // solc never writes a mapping head, so it stays blank.
  await expect(reserved.nth(0)).not.toContainText('0x');
});

test('a mapping entry written by the constructor appears as a keccak-derived child', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page
    .locator('.cm-content')
    .fill(
      'pragma solidity 0.8.36;\ncontract M {\n  mapping(address => uint256) internal balances;\n  constructor() {\n    balances[address(0x1)] = 5;\n  }\n}',
    );
  await page.getByRole('button', { name: 'Compile' }).click();
  const grid = page.getByRole('grid', { name: 'Storage layout' });
  await expect(grid).toBeVisible({ timeout: 60_000 });

  // Before any run the head is reserved and has no children.
  await expect(grid.locator('[data-testid="storage-derived"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Deploy locally' }).click();
  const derived = grid.locator('[data-testid="storage-derived"]');
  await expect(derived).toHaveCount(1, { timeout: 60_000 });
  // The address is the derivation, written the way the EVM computes it.
  await expect(derived).toContainText('keccak(');
  await expect(derived).toContainText('balances[');
  await expect(derived).toContainText('5');
  await expect(derived).toContainText('not the next slot');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});
