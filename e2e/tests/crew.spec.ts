import { expect, test } from '@playwright/test';
import { addPlace, addRating, expectNoSidewaysScroll, friendWithCrew, startClean } from './support';

test.beforeEach(({ page, request }) => startClean(page, request));

test("joins a crew, reads and hides a friend's surfs, then leaves", async ({ page, request }) => {
  await addRating(request, await addPlace(request, 'Omaha Beach', 'The bar'), { size: 5, breaking: 5, note: 'Just right' });
  const invite = await friendWithCrew(request);

  await page.goto(`/join/${invite}`);
  await expect(page.getByTestId('crew-names')).toContainText('Dean');
  // The places are at the same pins, so they are filled in as the same.
  await expect(page.getByTestId('match-location').locator('option:checked')).toHaveText('Omaha');
  await expect(page.getByTestId('match-spot').locator('option:checked')).toHaveText('North end');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('crew-name').fill('Sam');
  await page.getByTestId('join-crew').click();

  // Both surfs are now at the one spot, each with a name.
  await expect(page).toHaveURL(/\/log$/);
  const ratings = page.getByTestId('rating');
  await expect(ratings).toHaveCount(2);
  await expect(ratings.filter({ hasText: 'Way too big' })).toContainText('North end, Omaha');
  await expect(ratings.filter({ hasText: 'Way too big' }).getByTestId('who')).toHaveText('Dean');
  await expect(ratings.filter({ hasText: 'Just right' })).toContainText('North end, Omaha');
  await expect(ratings.filter({ hasText: 'Just right' }).getByTestId('who')).toHaveText('You');
  await expectNoSidewaysScroll(page);

  await ratings.filter({ hasText: 'Way too big' }).getByTestId('rating-link').click();
  await expect(page.getByTestId('shared-rating')).toContainText('Dean');
  await expect(page.getByTestId('marked-time')).toHaveText(/^Surf 0[67]:00$/);
  await expect(page.getByTestId('save-rating')).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  await page.getByTestId('nav-log').click();
  await page.getByTestId('person').filter({ hasText: 'Dean' }).click();
  await expect(ratings).toHaveCount(1);
  await page.reload();
  await expect(ratings).toHaveCount(1); // Remembered.

  await page.getByTestId('nav-check').click();
  await page.getByTestId('open-day').first().click();
  await expect(page.getByTestId('past-rating')).toHaveCount(1);
  await page.getByTestId('person').filter({ hasText: 'Dean' }).click();
  await expect(page.getByTestId('past-rating')).toHaveCount(2);
  await expectNoSidewaysScroll(page);

  // A place that a friend has rated stays.
  await page.getByTestId('nav-places').click();
  await page.getByTestId('location-link').click();
  await page.getByTestId('spot-link').click();
  await expect(ratings).toHaveCount(2);
  await page.getByTestId('delete-spot').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByRole('alert')).toContainText('Someone else in your crew has logged surfs here');

  await page.getByTestId('account-menu').click();
  await page.getByTestId('nav-crew').click();
  await expect(page.getByTestId('member')).toHaveCount(2);
  await expect(page.getByTestId('remove-member')).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await page.getByTestId('leave-crew').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('start-crew')).toBeVisible();

  await page.getByTestId('nav-log').click();
  await expect(ratings).toHaveCount(1);
  await expect(ratings).toContainText('Just right');
  await expect(ratings).toContainText('North end, Omaha');
  await expect(page.getByTestId('person')).toHaveCount(0);
});

test('starts a crew and makes a link that works', async ({ page }) => {
  await page.goto('/crew');
  await page.getByTestId('crew-name').fill('Sam');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('start-crew').click();
  await expect(page.getByTestId('member')).toContainText('Sam');
  await page.getByTestId('make-invite').click();
  await expect(page.getByTestId('invite-link')).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/join\/[0-9a-f-]{69}$/);
  await expectNoSidewaysScroll(page);

  // Opened by someone who is in the crew already, it says so.
  await page.goto(await page.getByTestId('invite-link').inputValue());
  await expect(page.getByRole('alert')).toContainText('You are already in a crew');
});

test('uses the app without sharing, and explains a link that no longer works', async ({ page, request }) => {
  const invite = await friendWithCrew(request);
  await page.goto(`/join/${invite}`);
  await page.getByTestId('just-use').click();
  await expect(page).toHaveURL(/\/best$/);
  await page.getByTestId('nav-log').click();
  await expect(page.getByText('Nothing logged yet.')).toBeVisible();
  await page.goto(`/join/${invite}0`);
  await expect(page.getByRole('alert')).toContainText('does not work any more');
});
