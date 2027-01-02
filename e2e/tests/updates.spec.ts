import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { expectNoSidewaysScroll, startClean } from './support';

/** The list of the app's files that the service worker compares: a changed one is a new version. */
const MANIFEST = fileURLToPath(new URL('../.dist/browser/ngsw.json', import.meta.url));
const original = readFileSync(MANIFEST, 'utf8');

test.use({ serviceWorkers: 'allow' });
test.beforeEach(({ page, request }) => startClean(page, request));
test.afterEach(() => writeFileSync(MANIFEST, original));

function deployNewVersion(): void {
  const manifest = JSON.parse(original) as { timestamp: number };
  writeFileSync(MANIFEST, JSON.stringify({ ...manifest, timestamp: Date.now() }));
}

/** Opens the app and waits until the service worker is in charge of it. */
async function openInstalled(page: Page): Promise<void> {
  await page.goto('/settings');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

test('can be installed, and opens without a connection', async ({ page, request, context }) => {
  const reply = await request.get('/manifest.webmanifest');
  const { icons, display } = (await reply.json()) as { icons: { src: string }[]; display: string };
  expect(display).toBe('standalone');
  for (const { src } of icons) expect((await request.get(`/${src}`)).headers()['content-type']).toBe('image/png');

  await openInstalled(page);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('app-version')).toContainText('Version e2e');
  await page.getByTestId('check-for-updates').click();
  await expect(page.getByTestId('update-check')).toHaveText('Could not check. Are you online?');
  await context.setOffline(false);
});

test('offers a new version, and moves to it only when asked', async ({ page }) => {
  await openInstalled(page);
  await page.getByTestId('check-for-updates').click();
  await expect(page.getByTestId('update-check')).toHaveText('You have the latest version.');

  deployNewVersion();
  await page.getByTestId('check-for-updates').click();
  await expect(page.getByTestId('update-bar')).toContainText('A new version is ready');
  await expectNoSidewaysScroll(page);

  await page.getByTestId('update-later').click();
  await expect(page.getByTestId('update-bar')).toHaveCount(0);

  const reloaded = page.waitForEvent('load');
  await page.getByTestId('update-from-settings').click();
  await reloaded;
  await page.getByTestId('check-for-updates').click();
  await expect(page.getByTestId('update-check')).toHaveText('You have the latest version.');
  await expect(page.getByTestId('update-bar')).toHaveCount(0);
});
