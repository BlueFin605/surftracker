import { expect, test } from '@playwright/test';
import { addPlace, asNewPerson, expectNoSidewaysScroll, friendWithCrew, startClean } from './support';

test.beforeEach(({ page, request }) => startClean(page, request));

test('guides a new person to a place they can log at and see ranked, once', async ({ page }) => {
  await asNewPerson(page);
  await page.goto('/log');
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByTestId('nav-best')).toHaveCount(0);
  await page.getByTestId('save-level').click();
  await expect(page.getByRole('alert')).toContainText('Choose your level');
  await page.getByTestId('level-own').check();
  await expect(page.getByTestId('min-swell')).toBeVisible();
  await expectNoSidewaysScroll(page);
  await page.getByTestId('level-learner').check();
  await page.getByTestId('save-level').click();

  await expect(page.getByRole('heading', { name: 'Add your first place' })).toBeFocused();
  await page.getByTestId('location-name').fill('Omaha');
  await page.getByTestId('pin-lat').fill('-36.34');
  await page.getByTestId('pin-lon').fill('174.8');
  await page.getByTestId('facing-point').selectOption('North-east');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('save-location').click();

  await expect(page.getByRole('heading', { name: 'You are ready' })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await page.getByTestId('finish').click();
  await expect(page).toHaveURL(/\/best$/);
  await page.getByTestId('best-tomorrow').click();
  await expect(page.getByTestId('best-place')).toContainText('Omaha');
  await expect(page.getByTestId('score-note')).toContainText('(learner)');

  await page.getByTestId('nav-log').click();
  await page.getByTestId('add-rating').click();
  await expect(page.getByTestId('rating-spot').locator('option:checked')).toHaveText('Omaha');

  // Not again, even on another device.
  await page.evaluate(() => localStorage.clear());
  await page.goto('/places');
  await expect(page.getByTestId('location')).toHaveCount(1);
  await page.goto('/welcome');
  await expect(page).toHaveURL(/\/best$/);
});

test('can be skipped, and says what is still missing', async ({ page }) => {
  await asNewPerson(page);
  await page.goto('/best');
  await page.getByTestId('skip-level').click();
  await page.getByTestId('skip-place').click();
  await expect(page.getByTestId('add-first-place')).toBeVisible();
  await page.getByTestId('finish').click();
  await expect(page).toHaveURL(/\/best$/);
  await page.getByTestId('account-menu').click();
  await page.getByTestId('nav-profile').click();
  await expect(page.getByTestId('level')).toHaveValue('Intermediate');
});

test('does not ask for a place when the person has one', async ({ page, request }) => {
  await addPlace(request, 'Piha', 'The bar', await asNewPerson(page));
  await page.goto('/best');
  await page.getByTestId('level-expert').check();
  await page.getByTestId('save-level').click();
  await expect(page.getByRole('heading', { name: 'You are ready' })).toBeVisible();
});

test("lets an invite come first, and then uses the crew's places", async ({ page, request }) => {
  await asNewPerson(page);
  await page.goto(`/join/${await friendWithCrew(request)}`);
  await page.getByTestId('crew-name').fill('Sam');
  await page.getByTestId('join-crew').click();
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByTestId('level-advanced').check();
  await page.getByTestId('save-level').click();
  await expect(page.getByRole('heading', { name: 'You are ready' })).toBeVisible();
});
