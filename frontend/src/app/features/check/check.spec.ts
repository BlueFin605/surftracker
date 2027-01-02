import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { DEFAULT_PROFILE, type Conditions, type ForecastDay, type LocationForecast } from '@surftracker/surf-core';
import { addDays, toLocalDate } from '../../shared/local-time';
import { aLocation, aRating, aSpot, openPage } from '../../testing/page';
import { Check } from './check';
import { DAY_HOURS, WEEK_HOURS, bestOfDay, clock, daylightTides, spotRows, swellText, tideText, weekStart, windText } from '../../shared/forecast-chart/forecast-model';

const today = toLocalDate(new Date().toISOString());

/** A day whose swell is 0.5 m, or 1.5 m from 13:00 to 14:00. High tide is at 08:30 and low tide at 14:30. */
const aDay = (date: string, over: Partial<ForecastDay> = {}): ForecastDay => ({
  date,
  status: 'ok',
  hours: Array.from({ length: 24 }, (_, localHour) => ({
    at: `${date}T00:00:00.000Z`,
    localHour,
    conditions: {
      swellHeightM: localHour === 13 || localHour === 14 ? 1.5 : 0.5,
      swellDirectionDeg: 45,
      swellPeriodS: 11,
      windSpeedKmh: 8,
      windDirectionDeg: 200,
      tideHeightM: Math.cos(((localHour - 8.5) / 12) * 2 * Math.PI),
    },
  })),
  ...over,
});
const rated = aRating({ lookedUp: { swellHeightM: 0.5 }, breaking: 5, worthTrip: 5 });
const bigDay = aRating({ id: 'r2', lookedUp: { swellHeightM: 1.5 }, breaking: 8, worthTrip: 2 });

describe('forecast model', () => {
  it('starts the week today, or three days before a date outside the coming week', () => {
    expect(weekStart('2026-12-26', '2026-12-26')).toBe('2026-12-26');
    expect(weekStart('2027-01-01', '2026-12-26')).toBe('2026-12-26');
    expect(weekStart('2027-01-02', '2026-12-26')).toBe('2026-12-30');
    expect(weekStart('2026-01-02', '2026-12-26')).toBe('2025-12-30');
  });

  it('scores each hour shown for each spot, from ratings where there are similar ones', () => {
    const [north, south] = spotRows([{ ...aSpot(), ratings: [rated], crewRatings: [] }, { ...aSpot({ id: 's2', name: 'South end' }), ratings: [], crewRatings: [] }], [aDay(today)], DAY_HOURS, DEFAULT_PROFILE);
    expect(north.days[0][0]).toEqual({ source: 'ratings', score: 5, best: true });
    expect(north.days[0][7]).toMatchObject({ source: 'forecast', best: false });
    expect(south.days[0].findIndex((c) => c.best)).toBe(7); // 13:00, when the swell is up.
  });

  it("finds the day's best in any daylight hour, not only those in the week view", () => {
    expect(WEEK_HOURS).not.toContain(13);
    const found = bestOfDay(aDay(today), [{ ...aSpot(), ratings: [], crewRatings: [] }], DEFAULT_PROFILE);
    expect(found).toMatchObject({ spotName: 'North end', hour: 13 });
    expect(found?.score).toBeGreaterThan(4);
    // Half a metre suits a learner better than the bigger swell at 13:00.
    expect(bestOfDay(aDay(today), [{ ...aSpot(), ratings: [], crewRatings: [] }], { minSwellM: 0.5, maxSwellM: 1 })?.hour).toBe(6);
    expect(bestOfDay(aDay(today, { hours: [] }), [{ ...aSpot(), ratings: [], crewRatings: [] }], DEFAULT_PROFILE)).toBeUndefined();
    expect(bestOfDay(aDay(today), [], DEFAULT_PROFILE)).toBeUndefined();
  });

  it('gives daylight tides as times of day', () => {
    const tides = daylightTides(aDay(today));
    expect(tides.map((t) => [t.high, clock(t.hour)])).toEqual([
      [true, '08:30'],
      [false, '14:30'],
    ]);
    expect(daylightTides(aDay(today, { hours: [] }))).toEqual([]);
  });

  it('says in words what is known', () => {
    const conditions: Conditions = { swellHeightM: 0.54, swellDirectionDeg: 45, swellPeriodS: 10.6, windSpeedKmh: 16.8, windDirectionDeg: 200, tideHeightM: 1.24, tideStage: 'high', tideRising: false };
    expect([windText(conditions), swellText(conditions), tideText(conditions)]).toEqual(['Wind 17 km/h from SSW', 'Swell 0.5 m from NE, 11 s', 'Tide high falling 1.2 m']);
    expect([windText({}), swellText({}), tideText({})]).toEqual(['Wind not available', 'Swell not available', 'Tide not available']);
    expect(swellText({ swellHeightM: 1 })).toBe('Swell 1.0 m');
  });
});

describe('Check (FR6)', () => {
  const forecastOf = (over: Partial<LocationForecast> = {}, day: (date: string) => ForecastDay = aDay) =>
    jest.fn((_id: string, from: string) =>
      Promise.resolve({
        location: aLocation(),
        days: Array.from({ length: 7 }, (_, i) => day(addDays(from, i))),
        spots: [{ ...aSpot(), ratings: [bigDay, rated], crewRatings: [] }],
        profile: DEFAULT_PROFILE,
        ...over,
      }),
    );
  const open = (url: string, forecast: jest.Mock, api: object = {}) =>
    openPage([{ path: 'check', component: Check }], url, { locations: jest.fn().mockResolvedValue([aLocation()]), forecast, ...api });
  const address = () => TestBed.inject(Router).url;

  it("shows seven days from today with each day's best, and no past ratings", async () => {
    const forecast = forecastOf();
    const page = await open('/check', forecast);
    expect(forecast.mock.calls).toEqual([['l1', today]]);
    expect(page.all('open-day')).toHaveLength(7);
    expect(page.all('open-day')[0].textContent).toMatch(/Best 5.0 at 06:00\s*North end/);
    expect(page.all('score')).toHaveLength(35);
    expect(page.all('own-score')).toHaveLength(35);
    expect(page.all('past-rating')).toHaveLength(0);
    expect(page.get('data-credit').textContent).toContain('Open-Meteo.com');
    // One line for each day, so nothing is drawn across the night.
    expect(page.get('swell-line').getAttribute('d')?.match(/M/g)).toHaveLength(7);
  });

  it('scores for the swell the person prefers, and says so', async () => {
    const spots = [{ ...aSpot(), ratings: [], crewRatings: [] }];
    const page = await open(`/check?locationId=l1&date=${today}&view=day`, forecastOf({ spots, profile: { minSwellM: 0.5, maxSwellM: 0.9 } }));
    expect(page.all('score')[0].textContent).toBe('5');
    expect(page.all('score')[7].textContent).not.toBe('5'); // 13:00, when the swell is up.
    expect(page.get('score-note').textContent).toContain('for 0.5 to 0.9 m of swell.');
    expect(page.get('score-note').querySelector('a')?.getAttribute('href')).toBe('/settings');
  });

  it('opens a day with every daylight hour, tide times and past ratings, and goes back', async () => {
    const forecast = forecastOf();
    const page = await open('/check?locationId=l1&hour=9', forecast);
    page.all('open-day')[2].click();
    await page.settle();
    expect(address()).toBe(`/check?locationId=l1&date=${addDays(today, 2)}&view=day`);
    expect(page.all('score')).toHaveLength(15);
    expect(page.all('best-hour')).toHaveLength(1);
    expect(page.all('tide-turn').map((t) => t.textContent)).toEqual(['High 08:30', 'Low 14:30']);
    expect(page.get('selected-time').textContent).toContain('09:00');
    const ratings = () => page.all('past-rating').map((r) => [r.textContent.includes('Similar conditions'), r.textContent.includes('Breaking 5')]);
    expect(ratings()).toEqual([
      [true, true],
      [false, false],
    ]);

    await page.click('back-to-week');
    expect(page.all('open-day')).toHaveLength(7);
    expect(forecast).toHaveBeenCalledTimes(1);
  });

  it("opens each spot in Google Maps from its past ratings, at the spot's own pin", async () => {
    const spots = [{ ...aSpot(), ratings: [rated], crewRatings: [] }, { ...aSpot({ id: 's2', name: 'South end', lat: -36.35, lon: 174.78 }), ratings: [], crewRatings: [] }];
    const page = await open(`/check?locationId=l1&date=${today}&view=day`, forecastOf({ spots }));
    const links = page.all('spot-ratings').map((box) => box.querySelector('[data-testid="open-in-maps"]')?.getAttribute('href')?.split('query=')[1]);
    expect(links).toEqual(['-36.34%2C174.79', '-36.35%2C174.78']);
  });

  it('moves through the hours with the keyboard, which changes the similar ratings', async () => {
    const page = await open(`/check?locationId=l1&date=${today}&hour=12&view=day`, forecastOf());
    const chart = page.get('forecast-chart');
    expect(chart.getAttribute('aria-valuetext')).toContain('12:00. North end 5 out of 5. Wind 8 km/h from SSW. Swell 0.5 m from NE, 11 s. Tide');
    chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await page.settle();
    expect(page.get('swell-caption').textContent).toContain('1.5 m');
    expect(page.all('past-rating')[0].textContent).toMatch(/Similar conditions.*Breaking 8: dumping/);
    chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    await page.settle();
    expect(page.get('selected-time').textContent).toContain('20:00');
  });

  it('picks the time that was tapped', async () => {
    const page = await open('/check?locationId=l1&hour=6', forecastOf());
    page.get('forecast-chart').dispatchEvent(new MouseEvent('click', { clientX: 140 + 26 + 13, bubbles: true })); // Second day, second column.
    await page.settle();
    expect(page.get<HTMLInputElement>('check-date').value).toBe(addDays(today, 1));
    expect(page.get('selected-time').textContent).toContain('09:00');
  });

  it('keeps a newly chosen location when going back from a day', async () => {
    const forecast = forecastOf();
    const locations = jest.fn().mockResolvedValue([aLocation(), aLocation({ id: 'l2', name: 'Piha' })]);
    const page = await open('/check?locationId=l1', forecast, { locations });
    await page.fill('check-location', 'l2');
    expect(address()).toBe(`/check?locationId=l2&date=${today}`);
    page.all('open-day')[1].click();
    await page.settle();
    TestBed.inject(Location).back();
    await page.settle();
    expect(page.get<HTMLSelectElement>('check-location').value).toBe('l2');
    expect(forecast.mock.calls).toEqual([
      ['l1', today],
      ['l2', today],
    ]);
  });

  it('loads more only when a day is outside the week', async () => {
    const forecast = forecastOf();
    const page = await open(`/check?locationId=l1&date=${addDays(today, 5)}&view=day`, forecast);
    await page.click('next-day');
    expect(forecast.mock.calls).toEqual([['l1', today]]);
    await page.click('next-day');
    expect(forecast).toHaveBeenLastCalledWith('l1', addDays(today, 4));
    await page.fill('check-date', '2026-01-10');
    expect(forecast).toHaveBeenLastCalledWith('l1', '2026-01-07');
    expect(page.get('day-title').textContent).toBe('Sat 10 Jan');
  });

  it('says when days are beyond the forecast and still shows past ratings (FR6.3)', async () => {
    const lastTwo = (date: string) => (date > addDays(today, 4) ? aDay(date, { status: 'beyond_forecast', hours: [] }) : aDay(date));
    const page = await open('/check', forecastOf({}, lastTwo));
    expect(page.get('lookup-message').textContent).toContain('the later days have none yet');
    page.all('open-day')[6].click();
    await page.settle();
    expect(page.get('lookup-message').textContent).toContain('further ahead than the swell forecast reaches');
    expect(page.all('past-rating')).toHaveLength(2);
    expect(page.get('wind-caption').textContent).toContain('not available');
  });

  it("adds the crew's ratings by name, which never count in the scores, and hides a person when asked", async () => {
    localStorage.clear();
    const sams = { ...aRating({ id: 'r3', at: '2026-12-22T00:00:00.000Z', lookedUp: { swellHeightM: 0.5 }, breaking: 1, worthTrip: 1 }), by: { id: 'm2', name: 'Sam' } };
    const url = `/check?locationId=l1&date=${today}&hour=12&view=day`;
    const scores = async (crewRatings: (typeof sams)[]) => {
      const page = await open(url, forecastOf({ spots: [{ ...aSpot(), ratings: [bigDay, rated], crewRatings }] }));
      return { page, shown: page.all('score').map((s) => s.textContent) };
    };
    const alone = await scores([]);
    expect(alone.page.all('who')).toHaveLength(0);
    expect(alone.page.all('person')).toHaveLength(0);
    TestBed.resetTestingModule();
    const { page, shown } = await scores([sams]);
    expect(shown).toEqual(alone.shown);
    const people = () => page.all('past-rating').map((r) => r.querySelector('[data-testid="who"]')?.textContent);
    expect(people()).toEqual(['Sam', 'You', 'You']);
    page.all('person')[1].click();
    await page.settle();
    expect(people()).toEqual(['You', 'You']);
  });

  it('says when the date is cleared, and stays where it was', async () => {
    const forecast = forecastOf();
    const page = await open('/check?locationId=l1', forecast);
    await page.fill('check-date', '');
    expect(page.alert()).toBe('Choose a valid date.');
    expect(address()).toBe('/check?locationId=l1');
    expect(forecast).toHaveBeenCalledTimes(1);
  });

  it('asks again when moving to another day after a failed request', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const forecast = forecastOf().mockRejectedValueOnce(new Error('x'));
    const page = await open(`/check?locationId=l1&date=${today}&view=day`, forecast);
    expect(page.alert()).toContain('Something went wrong');
    await page.click('next-day');
    expect(forecast.mock.calls).toEqual([
      ['l1', today],
      ['l1', today],
    ]);
    expect(page.all('score')).toHaveLength(15);
    log.mockRestore();
  });

  it('shows the forecast for a location with no spots, and a failed request', async () => {
    const page = await open('/check', forecastOf({ spots: [] }));
    expect(page.text()).toContain('Add a spot to see scores here');
    expect(page.all('open-day')[0].textContent).toContain('See the day');
    TestBed.resetTestingModule();
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const failed = await open('/check', jest.fn().mockRejectedValue(new Error('x')));
    expect(failed.alert()).toContain('Something went wrong');
    log.mockRestore();
  });
});
