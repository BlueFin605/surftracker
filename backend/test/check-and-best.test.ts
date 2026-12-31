import { DEFAULT_PROFILE, type BestPlaces, type LocationForecast } from '@surftracker/surf-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupApi } from './support/api';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

// 09:00 on 27 December at Omaha: 0.54 m from 88 degrees, 7.35 s, wind from 52, high tide
const SIMILAR = { swellHeightM: 0.6, swellDirectionDeg: 80, swellPeriodS: 5, windDirectionDeg: 50, tideStage: 'high' };

async function withTwoSpots(...args: Parameters<typeof setupApi>) {
  const api = setupApi(...args);
  const location = await api.addLocation();
  const north = await api.addSpot(location.id);
  const south = await api.addSpot(location.id, { name: 'South end', lat: -36.36 });
  return { ...api, location, north, south };
}

describe('GET /locations/{id}/forecast (FR6)', () => {
  it("gives seven days of the location's conditions, and each spot with its ratings, newest first", async () => {
    const { call, location, north, south, addRating, fetchImpl } = await withTwoSpots();
    const older = await addRating(north.id, { at: '2025-01-14T20:00:00Z' });
    const newer = await addRating(north.id, { at: '2025-01-14T22:00:00Z' });
    fetchImpl.mockClear();

    const { status, body } = await call('GET', `/locations/${location.id}/forecast?from=2026-12-27`);
    const forecast = body as LocationForecast;
    expect(status).toBe(200);
    expect(forecast.location).toMatchObject({ name: 'Omaha', lat: -36.34 });
    expect(forecast.days.map((d) => d.date)).toEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(forecast.days.every((d) => d.status === 'ok' && d.hours.length === 24)).toBe(true);
    expect(forecast.days[0]!.hours[9]).toMatchObject({ localHour: 9, conditions: { swellHeightM: 0.54, swellPeriodS: 7.35, windSpeedKmh: 16.8, tideStage: 'high' } });
    expect(forecast.spots.map((s) => [s.id, s.ratings.map((r) => r.id)])).toEqual([
      [north.id, [newer.id, older.id]],
      [south.id, []],
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('works for a location with no spots', async () => {
    const { call, addLocation } = setupApi();
    const { id } = await addLocation();
    const { body } = await call('GET', `/locations/${id}/forecast?from=2026-12-27`);
    expect(body as LocationForecast).toMatchObject({ days: [{ status: 'ok' }, {}, {}, {}, {}, {}, {}], spots: [] });
  });

  it('says which days are beyond the forecast and still gives past ratings (FR6.3)', async () => {
    const { call, location, north, addRating } = await withTwoSpots();
    await addRating(north.id);
    const forecast = (await call('GET', `/locations/${location.id}/forecast?from=2027-01-05`)).body as LocationForecast;
    expect(forecast.days.map((d) => d.status)).toEqual(['ok', 'ok', ...Array<string>(5).fill('beyond_forecast')]);
    expect(forecast.spots[0]!.ratings).toHaveLength(1);
  });

  it("refuses a bad date and another person's location", async () => {
    const { call, location } = await withTwoSpots();
    expect(await call('GET', `/locations/${location.id}/forecast`)).toMatchObject({ status: 400, body: { field: 'from' } });
    expect((await call('GET', `/locations/${location.id}/forecast?from=2026-12-27`, { as: 'u2' })).status).toBe(404);
  });
});

describe('GET /best (FR7)', () => {
  it('ranks spots, scoring from ratings where there are similar ones and from the forecast otherwise', async () => {
    const { call, north, south, addRating, addUnanswered } = await withTwoSpots();
    await addRating(south.id, { worthTrip: 5, corrections: SIMILAR });
    await addRating(south.id, { worthTrip: 4, corrections: SIMILAR });
    // Neither counts: it does not say whether it was worth the trip.
    await addUnanswered(south.id, { breaking: 5, corrections: SIMILAR });
    await addUnanswered(north.id, { breaking: 5, corrections: SIMILAR });
    const { body } = await call('GET', '/best?date=2026-12-27');
    const best = body as BestPlaces;
    expect(best.date).toBe('2026-12-27');
    expect(best.entries).toMatchObject([
      { spotId: south.id, spotName: 'South end', lat: south.lat, lon: south.lon, locationName: 'Omaha', source: 'ratings', ratingCount: 2, score: 4.5 },
      { spotId: north.id, source: 'forecast', ratingCount: 0, score: expect.closeTo(2.25, 2) as number },
    ]);
    // The swell peaks at 0.58 m from 12:00 to 14:00, and the wind off the sea is lightest at 14:00.
    expect(best.entries[1]!.best).toMatchObject({ localHour: 14, conditions: { swellHeightM: 0.58 } });
  });

  it('leaves out the hours that have passed today, and says when the daylight is over', async () => {
    // Midnight at Omaha is 11:00 UTC.
    const bestAt = async (now: string, date = '2026-12-27') => {
      const { call } = await withTwoSpots(undefined, new Date(now));
      const { entries } = (await call('GET', `/best?date=${date}`)).body as BestPlaces;
      return entries[0]!;
    };
    expect((await bestAt('2026-12-26T11:30:00Z')).best!.localHour).toBe(14); // 00:30, so the whole day is to come.
    expect((await bestAt('2026-12-27T01:59:00Z')).best!.localHour).toBe(14); // 14:59: the hour is not over yet.
    expect((await bestAt('2026-12-27T02:01:00Z')).best!.localHour).toBeGreaterThanOrEqual(15);
    expect((await bestAt('2026-12-27T07:59:00Z')).best!.localHour).toBe(20);

    const evening = await bestAt('2026-12-27T08:01:00Z'); // 21:01
    expect(evening).toMatchObject({ status: 'ok', source: 'none', daylightOver: true });
    expect(evening).not.toHaveProperty('score');

    for (const other of ['2026-12-26', '2026-12-28']) {
      const entry = await bestAt('2026-12-27T08:01:00Z', other);
      expect(entry.source).toBe('forecast'); // Another day is scored whole, also one that is over.
      expect(entry).not.toHaveProperty('daylightOver');
    }
  });

  it('lists spots without a forecast last, still in the list', async () => {
    const { call } = await withTwoSpots();
    const { status, body } = await call('GET', '/best?date=2027-01-07');
    expect(status).toBe(200);
    expect((body as BestPlaces).entries).toMatchObject([{ source: 'none', status: 'beyond_forecast' }, { source: 'none' }]);
  });

  it('makes 2 requests, not 40, to look up 20 locations (NFR4)', async () => {
    const { call, addLocation, addSpot, fetchImpl } = setupApi();
    for (let i = 0; i < 20; i++) {
      const { id } = await addLocation(`Beach ${i}`, 'u1', { lat: -36 - i / 10 });
      await addSpot(id);
    }
    await addLocation('No spots', 'u1', { lat: -30 });
    const { entries } = (await call('GET', '/best?date=2026-12-27')).body as BestPlaces;
    expect(entries.map((s) => s.status)).toEqual(Array(20).fill('ok'));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[0]![0])).not.toContain('-30.00');
  });

  it('refuses a bad date, and is empty for a person with no spots', async () => {
    const { call } = await withTwoSpots();
    expect(await call('GET', '/best?date=27-12-2026')).toMatchObject({ status: 400, body: { field: 'date' } });
    expect(await call('GET', '/best?date=2026-12-27', { as: 'u2' })).toEqual({ status: 200, body: { date: '2026-12-27', entries: [], profile: DEFAULT_PROFILE } });
  });
});
