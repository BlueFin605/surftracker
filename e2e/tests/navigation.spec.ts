import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoSidewaysScroll, startClean } from './support';

test.beforeEach(({ page, request }) => startClean(page, request));

const PLACES = ['nav-best', 'nav-check', 'nav-log', 'nav-places'];

const idsIn = (page: Page) =>
  page.getByRole('navigation', { name: 'Main' }).locator('[data-testid]').evaluateAll((items) => items.map((item) => item.getAttribute('data-testid')));

async function expectTouchTarget(target: Locator): Promise<void> {
  expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(48);
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('has bottom tabs, and the rest under More', async ({ page }) => {
    await page.goto('/best');
    await expect(page.getByTestId('nav-more')).toBeInViewport();
    expect(await idsIn(page)).toEqual([...PLACES, 'nav-more']);
    for (const id of [...PLACES, 'nav-more']) await expectTouchTarget(page.getByTestId(id));

    await page.getByTestId('nav-more').click();
    await expect(page).toHaveURL(/\/more$/);
    await expect(page.getByTestId('nav-more')).toHaveAttribute('aria-current', 'page');
    const items = page.locator('app-more [data-testid]');
    await expect(items).toHaveCount(6);
    expect(await items.evaluateAll((all) => all.map((item) => item.getAttribute('data-testid')))).toEqual(['nav-crew', 'nav-settings', 'nav-faq', 'sign-out', 'menu-email', 'menu-version']);
    for (const id of ['nav-crew', 'nav-settings', 'nav-faq', 'sign-out']) await expectTouchTarget(page.getByTestId(id));
    await expectNoSidewaysScroll(page);

    await page.getByTestId('nav-settings').click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId('open-assistants')).toHaveText('AI assistants: Off');
    await expect(page.getByTestId('account-email')).toHaveText('dev@example.com');
    await expect(page.getByTestId('app-version')).toContainText('Version e2e');
    await expect(page.getByTestId('nav-more')).toHaveAttribute('aria-current', 'true');
    await expectTouchTarget(page.getByTestId('open-assistants'));
    await expectNoSidewaysScroll(page);

    await page.getByTestId('open-assistants').click();
    await expect(page).toHaveURL(/\/settings\/assistants$/);
    await expect(page.getByTestId('nav-more')).toHaveAttribute('aria-current', 'true');
  });

  test('takes the old addresses to Settings, and signs out from More', async ({ page }) => {
    await page.goto('/profile');
    await expect(page).toHaveURL(/\/settings$/);
    await page.goto('/assistants');
    await expect(page).toHaveURL(/\/settings\/assistants$/);
    await page.getByTestId('nav-more').click();
    await page.getByTestId('sign-out').click();
    await expect(page).toHaveURL(/\/signin$/);
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  });
});

test.describe('on a wide screen', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('has a sidebar that stays in view, with the More items at the bottom', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByTestId('open-assistants')).toBeVisible();
    expect(await idsIn(page)).toEqual([...PLACES, 'nav-crew', 'nav-settings', 'nav-faq', 'sign-out', 'menu-email', 'menu-version']);
    for (const id of [...PLACES, 'nav-crew', 'nav-settings', 'nav-faq', 'sign-out']) await expectTouchTarget(page.getByTestId(id));
    await expect(page.getByTestId('nav-settings')).toHaveAttribute('aria-current', 'page');

    // The button is to the right of the email and version, at the foot of the screen.
    const [who, button] = await Promise.all([page.getByTestId('menu-email').boundingBox(), page.getByTestId('sign-out').boundingBox()]);
    expect(button!.x).toBeGreaterThan(who!.x);
    expect(button!.y + button!.height).toBeGreaterThan(700);

    await page.getByTestId('app-version').scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 2000);
    await expect(page.getByTestId('nav-best')).toBeInViewport();
    await expect(page.getByTestId('sign-out')).toBeInViewport();
    await expectNoSidewaysScroll(page);

    await page.goto('/more');
    await expect(page).toHaveURL(/\/best$/);
    await page.getByTestId('sign-out').click();
    await expect(page).toHaveURL(/\/signin$/);
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  });
});
