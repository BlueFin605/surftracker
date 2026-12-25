import type { BestPlaces, LocationCheck } from '@surftracker/surf-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupApi } from './support/api';
import { savedResponses } from './support/open-meteo-fake';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

const MORNING = '2026-12-26T20:00:00Z'; // 09:00 on 27 December at Omaha: 0.54 m from 88 degrees, 4.15 s, wind from 52, high tide
const SIMILAR = { swellHeightM: 0.6, swellDirectionDeg: 80, swellPeriodS: 5, windDirectionDeg: 50, tideStage: 'high' };

async function withTwoSpots(...args: Parameters<typeof setupApi>) {
  const api = setupApi(...args);
  const location = await api.addLocation();
  const north = await api.addSpot(location.id);
  const south = await api.addSpot(location.id, { name: 'South end', lat: -36.36 });
  return { ...api, location, north, south };
}

describe('GET /locations/{id}/check (FR6)', () => {
  it('gives conditions for each spot, with ratings from similar conditions first (FR6.1, FR6.2)', async () => {
    const { call, location, north, south, addRating } = await withTwoSpots();
    const similar = await addRating(north.id, { at: '2025-01-10T00:00:00Z', corrections: SIMILAR });
    const newest = await addRating(north.id, { at: '2025-03-10T00:00:00Z', corrections: { ...SIMILAR, swellHeightM: 3 } });
    const older = await addRating(north.id, { at: '2025-02-10T00:00:00Z', corrections: { ...SIMILAR, swellHeightM: 3 } });

    const { status, body } = await call('GET', `/locations/${location.id}/check?at=${MORNING}`);
    const check = body as LocationCheck;
    expect(status).toBe(200);
    expect(check.location).toMatchObject({ name: 'Omaha' });
    expect(check.spots.map((s) => s.spot.id)).toEqual([north.id, south.id]);
    expect(check.spots[0]).toMatchObject({ status: 'ok', conditions: { swellHeightM: 0.54, swellPeriodS: 4.15, windSpeedKmh: 16.8, tideStage: 'high' } });
    expect(check.spots[0]!.ratings.map((r) => [r.id, r.similar])).toEqual([
      [similar.id, true],
      [newest.id, false],
      [older.id, false],
    ]);
    expect(check.spots[1]!.ratings).toEqual([]);
  });

  it('says when the date is beyond the forecast and still gives past ratings (FR6.3)', async () => {
    const { call, location, north, addRating } = await withTwoSpots();
    await addRating(north.id);
    for (const at of ['2027-01-06T20:00:00Z', '2027-06-01T00:00:00Z']) {
      const { body } = await call('GET', `/locations/${location.id}/check?at=${at}`);
      expect((body as LocationCheck).spots[0]).toMatchObject({ status: 'beyond_forecast', ratings: [{ similar: false }] });
    }
  });

  it("refuses a bad time and another person's location", async () => {
    const { call, location } = await withTwoSpots();
    expect(await call('GET', `/locations/${location.id}/check`)).toMatchObject({ status: 400, body: { field: 'at' } });
    expect((await call('GET', `/locations/${location.id}/check?at=${MORNING}`, { as: 'u2' })).status).toBe(404);
  });
});

describe('GET /best (FR7)', () => {
  it('ranks spots, scoring from ratings where there are similar ones and from the forecast otherwise', async () => {
    const { call, north, south, addRating } = await withTwoSpots();
    await addRating(south.id, { quality: 5, corrections: SIMILAR });
    await addRating(south.id, { quality: 4, corrections: SIMILAR });
    const { body } = await call('GET', '/best?date=2026-12-27');
    const best = body as BestPlaces;
    expect(best.date).toBe('2026-12-27');
    expect(best.entries).toMatchObject([
      { spotId: south.id, spotName: 'South end', locationName: 'Omaha', source: 'ratings', ratingCount: 2, score: 4.5 },
      { spotId: north.id, source: 'forecast', ratingCount: 0, score: 1.5 },
    ]);
    // The swell only reaches 0.3 m at 05:00; at 06:00 it is 0.4 m with a period under 6 s, and nothing later is better.
    expect(best.entries[1]!.best).toMatchObject({ localHour: 6, conditions: { swellHeightM: 0.4 } });
  });

  it('lists spots without a forecast last, still in the list', async () => {
    const { call } = await withTwoSpots();
    const { status, body } = await call('GET', '/best?date=2027-01-07');
    expect(status).toBe(200);
    expect((body as BestPlaces).entries).toMatchObject([{ source: 'none', status: 'beyond_forecast' }, { source: 'none' }]);
  });

  it('looks up 20 spots side by side, not one after another (NFR4)', async () => {
    const saved = savedResponses();
    let [running, most] = [0, 0];
    const slow = vi.fn<typeof fetch>(async (input) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return saved(input);
    });
    const { call, addLocation, addSpot } = setupApi(slow);
    const { id } = await addLocation();
    for (let i = 0; i < 20; i++) await addSpot(id, { name: `Spot ${i}`, lat: -36 - i / 10 });
    expect(((await call('GET', '/best?date=2026-12-27')).body as BestPlaces).entries).toHaveLength(20);
    expect(most).toBe(40);
  });

  it('refuses a bad date, and is empty for a person with no spots', async () => {
    const { call } = await withTwoSpots();
    expect(await call('GET', '/best?date=27-12-2026')).toMatchObject({ status: 400, body: { field: 'date' } });
    expect(await call('GET', '/best?date=2026-12-27', { as: 'u2' })).toEqual({ status: 200, body: { date: '2026-12-27', entries: [] } });
  });
});
