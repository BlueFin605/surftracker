import { expect, test, type Page } from '@playwright/test';
import { asNewPerson, expectNoSidewaysScroll } from './support';

/** As after signing out: the local stack otherwise signs everyone in. */
const signedOut = (page: Page) => page.addInitScript(() => sessionStorage.setItem('surftracker.signedOut', '1'));

test('shows a visitor what the app does, and answers questions', async ({ page }) => {
  await signedOut(page);
  await page.goto('/');
  await expect(page.getByTestId('landing-sign-in')).toBeInViewport();
  await expect(page.getByTestId('account-menu')).toHaveCount(0);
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
  await expect(page.getByTestId('sign-in').or(page.getByTestId('account-menu'))).toBeVisible();
});

test('opens the question a link names', async ({ page }) => {
  await signedOut(page);
  await page.goto('/faq#install');
  await expect(page.locator('#install p')).toBeInViewport();
  await expect(page.locator('details[open]')).toHaveCount(1);
});

test('has the FAQ in the menu of someone signed in, and skips the landing page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/best$/);
  await page.getByTestId('account-menu').click();
  await page.getByTestId('nav-faq').click();
  await expect(page).toHaveURL(/\/faq$/);
  await expect(page.getByTestId('nav-best')).toBeVisible();
  await expect(page.getByTestId('faq-sign-in')).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});

test('lets a new person read the FAQ before they finish the setup', async ({ page }) => {
  await asNewPerson(page);
  await page.goto('/best');
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByTestId('account-menu').click();
  await page.getByTestId('nav-faq').click();
  await expect(page).toHaveURL(/\/faq$/);
  await expect(page.getByTestId('faq-entry').first()).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/welcome$/);
});
