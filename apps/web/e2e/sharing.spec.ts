import { expect, test, type Page } from '@playwright/test';

async function compileFixture(page: Page) {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Assembly' })).toContainText('Main.sol:', {
    timeout: 60_000,
  });
}

test('share URL restores source, environment, selected contract, and pin in a clean context', async ({
  page,
  browser,
}) => {
  await compileFixture(page);

  // Non-default selection plus a pin, so restoration is distinguishable.
  await page.getByRole('combobox', { name: 'Contract' }).selectOption({ label: 'Main.sol:BaseA' });
  const row = page
    .locator('[data-testid="assembly-list"] button')
    .filter({ hasText: 'source bytes' })
    .first();
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  const pinnedIndex = await row.getAttribute('data-instruction-index');

  await page.getByRole('button', { name: 'Copy share link' }).click();
  const url = await page.locator('[data-testid="share-url"]').inputValue();
  expect(url).toContain('#s=');
  expect(url).not.toContain('motion');

  // Clean browser context: nothing carries over except the URL itself.
  const context = await browser.newContext();
  const restored = await context.newPage();
  await restored.goto(url);
  // The recipient recompiles locally and the selection/pin resolve again.
  await expect(restored.getByRole('region', { name: 'Assembly' })).toContainText('Main.sol:BaseA', {
    timeout: 60_000,
  });
  await expect(restored.locator('[role="status"]')).toContainText(
    '0.8.36+commit.8a079791.Emscripten.clang',
  );
  const restoredRow = restored.locator(`[data-instruction-index="${pinnedIndex}"]`);
  await expect(restoredRow).toHaveAttribute('aria-pressed', 'true');
  await context.close();
});

test('a malformed share link is recoverable and never crashes', async ({ page }) => {
  await page.goto('/#s=this-is-not-a-session');
  await expect(page.locator('[role="alert"]')).toContainText('could not be restored', {
    timeout: 30_000,
  });
  // The app still works with the bundled fixture.
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Compile' }).click();
  await expect(page.getByRole('region', { name: 'Assembly' })).toContainText(
    'Main.sol:PackedInheritance',
    { timeout: 60_000 },
  );
});

test('an unknown-version payload is rejected with the schema message', async ({ page }) => {
  // {"version":9} deflated+base64url, produced by the session codec rules.
  const payload = await page.evaluate(async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ version: 9 }));
    const stream = new Response(
      new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw')),
    );
    const compressed = new Uint8Array(await stream.arrayBuffer());
    let binary = '';
    for (const byte of compressed) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
  });
  await page.goto(`/#s=${payload}`);
  await expect(page.locator('[role="alert"]')).toContainText('versions 1 and 2 exist', {
    timeout: 30_000,
  });
});
