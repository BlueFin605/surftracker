import { expect, test } from '@playwright/test';
import { addPlace, dateIn, expectNoSidewaysScroll, startClean, isPhone } from './support';

test.beforeEach(({ page, request }) => startClean(page, request));

test('adds a location that starts with a spot, then another, each placed on the map', async ({ page }) => {
  await page.goto('/places');
  await page.getByTestId('add-location').click();
  await page.getByTestId('location-name').fill('Omaha');
  await page.getByTestId('map').click({ position: { x: 150, y: 120 } });
  await expect(page.getByTestId('pin-lat')).toHaveValue(/^-?\d/); // The tap filled the coordinates in.
  await page.getByTestId('pin-lat').fill('-36.34');
  await page.getByTestId('pin-lon').fill('174.8');
  const facing = page.getByTestId('facing-point').locator('option:checked');
  await page.getByTestId('facing-point').selectOption('North-east');
  await page.getByTestId('spot-facing').fill('46');
  await expect(facing).toHaveText('Custom');
  await page.getByTestId('spot-facing').fill('');
  await expect(facing).toHaveText('Not sure');
  await page.getByTestId('facing-point').selectOption('North-east');
  await expect(page.getByTestId('spot-facing')).toHaveValue('45');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('save-location').click();
  await expect(page.getByRole('heading', { name: 'Omaha' })).toBeVisible();
  const spots = page.getByTestId('spot');
  await expect(spots).toHaveCount(1);
  await expect(spots).toContainText('Omaha');
  await expect(spots).toContainText('-36.34, 174.8');
  await expectNoSidewaysScroll(page);

  await page.getByTestId('add-spot').click();
  await expect(facing).toHaveText('North-east'); // As the first spot.
  await page.getByTestId('spot-name').fill('North end');
  await page.getByTestId('map').click({ position: { x: 150, y: 120 } });
  await expect(page.getByTestId('pin-lat')).toHaveValue(/^-?\d/); // The tap filled the coordinates in.
  await page.getByTestId('pin-lat').fill('-36.35');
  await page.getByTestId('pin-lon').fill('174.78');
  await expect(page.getByTestId('open-in-maps')).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=-36.35%2C174.78');
  await page.getByTestId('spot-facing').fill('60');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('save-spot').click();

  await expect(spots).toHaveCount(2);
  await expect(spots.last()).toContainText('North end');
  await expect(spots.last()).toContainText('-36.35, 174.78');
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
  await page.getByTestId('size-5').check();
  await page.getByTestId('breaking-5').check();
  await page.getByTestId('worth-5').check();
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
  await page.getByTestId('size-8').check();
  await page.getByTestId('breaking-2').check();
  await page.getByTestId('worth-2').check();
  await page.getByTestId('save-rating').click();

  const ratings = page.getByTestId('rating');
  await expect(ratings).toHaveCount(2);
  await expect(ratings.first()).toContainText('Size 8: too big');
  await expect(ratings.first()).toContainText('3.5 m');
  await expect(ratings.first()).toContainText('Not worth the travel');
  await expect(ratings.last()).toContainText('Glassy');
  await expect(ratings.last()).toContainText('Absolutely worth the trip');
  await expectNoSidewaysScroll(page);

  // The first surf still shows its whole day, with the time marked.
  await ratings.last().getByTestId('rating-link').click();
  await expect(page.getByTestId('marked-time')).toHaveText('Your surf 07:00');
  await page.getByTestId('forecast-chart').press('End');
  await expect(page.getByTestId('reading')).toContainText('20:00');
  await expect(page.getByTestId('marked-time')).toHaveText('Your surf 07:00');
  await expectNoSidewaysScroll(page);

  await page.getByTestId('nav-check').click();
  await expect(page.getByTestId('open-day')).toHaveCount(7);
  await expect(page.getByTestId('open-day').nth(1)).toContainText('North end');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('open-day').nth(1).click();
  await expect(page.getByTestId('score')).toHaveCount(15);
  await expect(page.getByTestId('best-hour')).toHaveCount(1);
  await expectNoSidewaysScroll(page);

  // Move to 07:00, the time of the first surf.
  const chart = page.getByTestId('forecast-chart');
  await chart.press('Home');
  await chart.press('ArrowRight');
  await expect(page.getByTestId('selected-time')).toContainText('07:00');
  await expect(page.getByTestId('past-rating').first()).toContainText('Similar conditions');
  await expect(page.getByTestId('past-rating').first()).toContainText('Glassy');
  await expect(page.getByTestId('past-rating').last()).not.toContainText('Similar conditions');

  await expect(page.getByTestId('spot-ratings').getByTestId('open-in-maps')).toHaveAttribute('href', /query=-36\.35%2C174\.78$/);

  await page.goBack();
  await expect(page.getByTestId('open-day')).toHaveCount(7);

  await page.getByTestId('nav-best').click();
  await page.getByTestId('best-tomorrow').click();
  await expect(page.getByTestId('best-place')).toContainText('Omaha');
  await expect(page.getByTestId('best-place')).toContainText('5.0 / 5');
  await expect(page.getByTestId('best-spot')).toBeHidden();
  await page.getByTestId('best-place').click();
  await expect(page.getByTestId('best-spot')).toContainText('North end');
  await expect(page.getByTestId('best-source')).toHaveText('From your ratings (1)');
  await expect(page.getByTestId('best-spot').getByTestId('open-in-maps')).toHaveAttribute('href', /query=-36\.35%2C174\.78$/);
  await expectNoSidewaysScroll(page);

  await page.getByTestId('best-check').click();
  await expect(page.getByTestId('back-to-week')).toBeVisible();
  await page.getByTestId('nav-best').click();
  await page.getByTestId('best-date').fill(dateIn(20));
  await page.getByTestId('best-date').blur();
  await expect(page.getByTestId('lookup-message')).toContainText('further ahead');
});

test('reads the forecast by tapping and sliding', async ({ page, request }) => {
  await addPlace(request, 'Omaha', 'North end');
  await page.goto(`/check?date=${dateIn(0)}&hour=6`);
  const chart = page.getByTestId('forecast-chart');
  await chart.click({ position: { x: 26 * 2 + 13, y: 200 } });
  await expect(page.getByTestId('selected-time')).not.toContainText('06:00');

  await page.getByTestId('open-day').first().click();
  await expect(page.getByTestId('score')).toHaveCount(15);
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 5, box.y + 200, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId('selected-time')).toContainText('20:00');
  // Every hour is on the screen, with nothing to scroll sideways.
  expect(await page.getByTestId('chart-scroller').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('changes a rating, then deletes its location after a warning', async ({ page, request }) => {
  await addPlace(request, 'Tawharanui', 'Main break');
  await page.goto('/log/new');
  await page.getByTestId('save-rating').click();
  await expect(page.getByRole('alert')).toContainText('score');
  await page.getByTestId('size-5').check();
  await page.getByTestId('breaking-2').check();
  await page.getByTestId('worth-3').check();
  await page.getByTestId('save-rating').click();

  await page.getByTestId('rating-link').click();
  await expect(page.getByTestId('breaking-2')).toBeChecked();
  await page.getByTestId('breaking-4').check();
  await page.getByTestId('save-rating').click();
  await expect(page.getByTestId('rating')).toContainText('Breaking 4: good, a little soft');

  await page.getByTestId('nav-places').click();
  await page.getByTestId('location-link').click();
  await page.getByTestId('delete-location').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByRole('dialog')).toContainText('1 rating');
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('location')).toHaveCount(0);
  await expect(page).toHaveURL(/\/places$/);
});

test('scores for the swell the person prefers, chosen by level or by number', async ({ page, request }) => {
  await addPlace(request, 'Omaha', 'North end');
  const entry = page.getByTestId('best-entry');
  const bestScore = async (): Promise<number> => {
    await page.getByTestId('nav-best').click();
    await page.getByTestId('best-tomorrow').click(); // Late in the evening today has no score.
    await expect(entry).toContainText('/ 5');
    return Number(/(\d\.\d) \/ 5/.exec((await entry.textContent()) ?? '')?.[1]);
  };
  await page.goto('/best');
  await expect(page.getByTestId('score-note')).toContainText('0.7 to 1.5 m of swell (intermediate)');
  const intermediate = await bestScore();

  if (isPhone(page)) await page.getByTestId('nav-more').click();
  await expect(page.getByTestId('menu-version')).toHaveText('Version e2e');
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('level').selectOption('Learner');
  await expect(page.getByTestId('min-swell')).toHaveValue('0.5');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('save-profile').click();
  await expect(page.getByTestId('saved')).toBeVisible();
  expect(await bestScore()).toBeGreaterThan(intermediate); // The saved forecast is for about half a metre.
  await expect(page.getByTestId('score-note')).toContainText('(learner)');

  await page.getByTestId('score-note').getByRole('link').click();
  await page.getByTestId('max-swell').fill('0.8');
  await expect(page.getByTestId('level')).toHaveValue('');
  await page.getByTestId('save-profile').click();
  await expect(page.getByTestId('saved')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('max-swell')).toHaveValue('0.8');
  await page.getByTestId('nav-check').click();
  await expect(page.getByTestId('score-note')).toContainText('0.5 to 0.8 m of swell.');
  await expectNoSidewaysScroll(page);
});

test('uses a forecast site of their own and a surfcam, on a place and on a surf', async ({ page, request }) => {
  await addPlace(request, 'Omaha', 'North end');
  await page.goto('/settings');
  await page.getByTestId('site-name').fill('Windguru');
  await page.getByTestId('add-site').click();
  await expect(page.getByTestId('site')).toHaveText(['Surfline', 'SwellMap', 'Windguru']);
  await page.getByTestId('remove-site-0').click();
  await expect(page.getByTestId('site')).toHaveText(['SwellMap', 'Windguru']);
  await expectNoSidewaysScroll(page);

  await page.goto('/places');
  await page.getByRole('link', { name: 'Omaha' }).first().click();
  await page.getByTestId('add-forecast-link').click();
  await page.getByTestId('forecast-site-0').selectOption('Windguru');
  await page.getByTestId('forecast-url-0').fill('https://example.com/omaha');
  await page.getByTestId('add-surfcam').click();
  await page.getByTestId('surfcam-url-0').fill('https://example.com/cam.jpg');
  await page.getByTestId('surfcam-name-0').fill('North end');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('save-location').click();
  await expect(page.getByText('Saved.')).toBeVisible();

  await page.getByTestId('check-location').click();
  await expect(page.getByTestId('forecast-link')).toHaveAttribute('href', 'https://example.com/omaha');
  await expect(page.getByTestId('surfcam-link')).toHaveText('Surfcam: North end');
  await page.context().route('https://example.com/**', (route) => route.fulfill({ body: 'A picture' }));
  const opened = page.waitForEvent('popup');
  await page.getByTestId('surfcam-link').click();
  await (await opened).waitForURL(/^https:\/\/example\.com\/cam\.jpg\?t=\d+$/); // A new address, so never a saved picture.
  await (await opened).close();

  await page.goto('/best');
  const tile = page.getByTestId('best-entry');
  await expect(tile.getByTestId('best-spot')).toBeHidden();
  await expect(tile.getByTestId('forecast-link')).toBeVisible();
  await expect(tile.getByTestId('surfcam-link')).toBeVisible();
  await expectNoSidewaysScroll(page);

  await page.goto('/log/new');
  await expect(page.getByTestId('forecast-link')).toHaveText('Windguru');
  await page.getByTestId('rating-when').fill(`${dateIn(-1)}T07:00`);
  await page.getByTestId('size-5').check();
  await page.getByTestId('breaking-5').check();
  await page.getByTestId('worth-4').check();
  await page.getByLabel('Windguru rating').fill('3 stars');
  await expectNoSidewaysScroll(page);
  await page.getByTestId('save-rating').click();
  await expect(page.getByTestId('site-ratings')).toHaveText('Windguru: 3 stars');
});
