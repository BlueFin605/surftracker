import { expect, test } from '@playwright/test';
import { ports } from '../scripts/ports.mjs';
import { expectNoSidewaysScroll, openFromMore, startClean } from './support';

test.beforeEach(({ page, request }) => startClean(page, request));

test('turns assistant access on and off, and copies the address', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/places');
  await openFromMore(page, 'nav-settings');
  await expect(page.getByTestId('open-assistants')).toHaveText('AI assistants: Off');
  await page.getByTestId('open-assistants').click();
  await expect(page.getByTestId('access-off')).toBeChecked();
  await expectNoSidewaysScroll(page);

  await page.getByTestId('access-read').check();
  await page.getByTestId('save-access').click();
  await expect(page.getByTestId('saved')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('access-read')).toBeChecked();

  await page.getByTestId('access-change').check();
  await page.getByTestId('save-access').click();
  await expect(page.getByTestId('saved')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('access-change')).toBeChecked();

  const address = `http://127.0.0.1:${ports.backend}/mcp`;
  await expect(page.getByTestId('mcp-address')).toHaveText(address);
  await page.getByTestId('copy-address').click();
  await expect(page.getByTestId('copied')).toHaveText('Address copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await expectNoSidewaysScroll(page);

  await openFromMore(page, 'nav-settings');
  await expect(page.getByTestId('open-assistants')).toHaveText('AI assistants: Read and change');
});
