import { expect, test, type Page } from '@playwright/test';
import { asNewPerson, expectNoSidewaysScroll, isPhone, openFromMore } from './support';

/** As after signing out: the local stack otherwise signs everyone in. */
const signedOut = (page: Page) => page.addInitScript(() => sessionStorage.setItem('surftracker.signedOut', '1'));

test('shows a visitor what the app does, and answers questions', async ({ page }) => {
  await signedOut(page);
  await page.goto('/');
  await expect(page.getByTestId('landing-sign-in')).toBeInViewport();
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  for (const picture of await page.locator('app-landing img').all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(750);
  }
  await expectNoSidewaysScroll(page);

  await page.getByTestId('landing-faq').click();
  await expect(page).toHaveURL(/\/faq$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
  const cost = page.locator('#cost');
  await expect(cost.locator('p')).toBeHidden();
  await cost.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(cost.locator('p')).toBeVisible();
  await expectNoSidewaysScroll(page);

  await page.getByTestId('faq-home').click();
  await expect(page.getByTestId('landing-sign-in')).toBeInViewport();
  await page.getByTestId('landing-sign-in').click();
  await expect(page.getByTestId('sign-in').or(page.getByTestId('nav-best'))).toBeVisible();
});

test('opens the question a link names', async ({ page }) => {
  await signedOut(page);
  await page.goto('/faq#install');
  await expect(page.locator('#install p')).toBeInViewport();
  await expect(page.locator('details[open]')).toHaveCount(1);
});

test('has the FAQ among the More items of someone signed in, and skips the landing page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/best$/);
  await openFromMore(page, 'nav-faq');
  await expect(page).toHaveURL(/\/faq$/);
  if (isPhone(page)) await expect(page.getByTestId('nav-more')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('nav-best')).toBeVisible();
  await expect(page.getByTestId('faq-sign-in')).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});

test('lets a new person read the FAQ before they finish the setup', async ({ page }) => {
  await asNewPerson(page);
  await page.goto('/best');
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole('heading', { name: 'Welcome to surftracker' })).toBeVisible();
  await expect(page.getByTestId('nav-best')).toHaveCount(0);
  await openFromMore(page, 'nav-faq');
  await expect(page).toHaveURL(/\/faq$/);
  await expect(page.getByTestId('faq-entry').first()).toBeVisible();
  await page.goBack();
  if (isPhone(page)) {
    // Back through More, which has only what works before the setup is done.
    await expect(page.getByTestId('sign-out')).toBeVisible();
    await expect(page.getByTestId('nav-settings')).toHaveCount(0);
    await page.goBack();
  }
  await expect(page).toHaveURL(/\/welcome$/);
});

test('offers a new person who opens the FAQ directly only what works before the setup', async ({ page }) => {
  await asNewPerson(page);
  await page.goto('/faq');
  await expect(page.getByTestId('faq-entry').first()).toBeVisible();
  await expect(page.getByTestId('nav-best')).toHaveCount(0);
  await expect(page).toHaveURL(/\/faq$/);
});
