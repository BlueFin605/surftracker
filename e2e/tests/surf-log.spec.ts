import { expect, test } from '@playwright/test';
import { addPlace, dateIn, expectNoSidewaysScroll, startClean } from './support';

test.beforeEach(({ page, request }) => startClean(page, request));

test('adds a location with a spot placed on the map', async ({ page }) => {
  await page.goto('/places');
  await page.getByTestId('new-location-name').fill('Omaha');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('add-location').click();
  await expect(page.getByRole('heading', { name: 'Omaha' })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await page.getByTestId('add-spot').click();
  await page.getByTestId('spot-name').fill('North end');
  await page.getByTestId('map').click({ position: { x: 150, y: 120 } });
  await expect(page.getByTestId('spot-lat')).toHaveValue(/^-?\d/); // The tap filled the coordinates in.
  await page.getByTestId('spot-lat').fill('-36.35');
  await page.getByTestId('spot-lon').fill('174.78');
  await page.getByTestId('spot-facing').fill('60');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('save-spot').click();

  await expect(page.getByTestId('spot')).toContainText('North end');
  await expect(page.getByTestId('spot')).toContainText('-36.35, 174.78');
});

test('logs two surfs on one day, correcting a value, then uses them to check and rank', async ({ page, request }) => {
  await addPlace(request, 'Omaha', 'North end');
  const yesterday = dateIn(-1);

  await page.goto('/log');
  await page.getByTestId('add-rating').click();
  await page.getByTestId('rating-when').fill(`${yesterday}T07:00`);
  await page.getByTestId('rating-when').blur();
  await expect(page.getByTestId('lookup-status')).toContainText('Filled in for you');
  await expect(page.getByTestId('swellHeightM')).not.toHaveValue('');
  await page.getByTestId('size-3').check();
  await page.getByTestId('quality-5').check();
  await page.getByTestId('rating-note').fill('Glassy');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('save-and-add').click();
  await expect(page.getByTestId('saved')).toBeVisible();

  await page.getByTestId('rating-when').fill(`${yesterday}T15:00`);
  await page.getByTestId('rating-when').blur();
  await expect(page.getByTestId('lookup-status')).toContainText('Filled in for you');
  await page.getByTestId('swellHeightM').fill('3.5');
  await page.getByTestId('swellHeightM').blur();
  await expect(page.getByTestId('swellHeightM-state')).toContainText('Corrected (looked up:');
  await page.getByTestId('size-5').check();
  await page.getByTestId('quality-2').check();
  await page.getByTestId('save-rating').click();

  const ratings = page.getByTestId('rating');
  await expect(ratings).toHaveCount(2);
  await expect(ratings.first()).toContainText('Size 5, quality 2');
  await expect(ratings.first()).toContainText('3.5 m');
  await expect(ratings.last()).toContainText('Glassy');
  await expectNoSidewaysScroll(page);

  await page.getByTestId('nav-check').click();
  await page.getByTestId('check-when').fill(`${dateIn(1)}T07:00`);
  await page.getByTestId('check-when').blur();
  await expect(page.getByTestId('spot-check')).toContainText('North end');
  await expect(page.getByTestId('past-rating').first()).toContainText('Similar conditions');
  await expect(page.getByTestId('past-rating').first()).toContainText('Glassy');
  await expect(page.getByTestId('past-rating').last()).not.toContainText('Similar conditions');
  await expectNoSidewaysScroll(page);

  await page.getByTestId('nav-best').click();
  await page.getByTestId('best-tomorrow').click();
  await expect(page.getByTestId('best-entry')).toContainText('North end, Omaha');
  await expect(page.getByTestId('best-source')).toHaveText('From your ratings (1)');
  await expect(page.getByTestId('best-entry')).toContainText('5.0 / 5');
  await expectNoSidewaysScroll(page);

  await page.getByTestId('best-date').fill(dateIn(20));
  await page.getByTestId('best-date').blur();
  await expect(page.getByTestId('lookup-message')).toContainText('further ahead');
});

test('changes a rating, then deletes its location after a warning', async ({ page, request }) => {
  await addPlace(request, 'Tawharanui', 'Main break');
  await page.goto('/log/new');
  await page.getByTestId('save-rating').click();
  await expect(page.getByRole('alert')).toContainText('score');
  await page.getByTestId('size-2').check();
  await page.getByTestId('quality-2').check();
  await page.getByTestId('save-rating').click();

  await page.getByTestId('rating-link').click();
  await expect(page.getByTestId('quality-2')).toBeChecked();
  await page.getByTestId('quality-4').check();
  await page.getByTestId('save-rating').click();
  await expect(page.getByTestId('rating')).toContainText('Size 2, quality 4');

  await page.getByTestId('nav-places').click();
  await page.getByTestId('location-link').click();
  await page.getByTestId('delete-location').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByRole('dialog')).toContainText('1 rating');
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('location')).toHaveCount(0);
  await expect(page).toHaveURL(/\/places$/);
});
