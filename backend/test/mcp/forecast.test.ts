/** find_best_spots and get_forecast give what the web app gives for the same data. */
import { scoreSpot, type BestPlaces, type LocationForecast } from '@surftracker/surf-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSON_DAILY_CALLS } from '../../src/conditions/lookup';
import { setupApi } from '../support/api';
import { callTool } from '../support/mcp';

const DATE = '2026-12-27';
// Like 09:00 that day at Omaha, so a surf with these counts towards the score.
const SIMILAR = { swellHeightM: 0.6, swellDirectionDeg: 80, swellPeriodS: 5, windDirectionDeg: 50, tideStage: 'high' };

interface Best {
  date: string;
  spots: { spotId: string; score?: number; scoredFrom: string; similarSurfs?: number; forecast: string; daylightOver?: boolean; best?: { at: string; localTime: string; swellHeightM: number } }[];
  nextCursor?: string;
}
interface Forecast {
  days: { date: string; forecast: string; hours: { localTime: string; swellHeightM: number }[] }[];
  spots: { spotId: string; days: { date: string; score?: number; bestTime?: string }[] }[];
  nextCursor?: string;
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());

async function twoSpots() {
  const api = setupApi();
  const location = await api.addLocation();
  const north = await api.addSpot(location.id, { facingDeg: 90 });
  const south = await api.addSpot(location.id, { name: 'South end' });
  await api.addRating(south.id, { worthTrip: 5, corrections: SIMILAR });
  await api.addRating(south.id, { worthTrip: 4, corrections: SIMILAR });
  await api.call('PATCH', '/profile', { body: { minSwellM: 0.5, maxSwellM: 1 } });
  return { api, location, north, south };
}

describe('find_best_spots', () => {
  it('ranks and scores as the Best page does, without writing anything AWS refuses', async () => {
    const { api, south } = await twoSpots();
    const web = (await api.call('GET', `/best?date=${DATE}`)).body as BestPlaces;
    const { body, denied } = await callTool<Best>(api, 'find_best_spots', { date: DATE });
    expect(denied).toEqual([]);
    expect(body).toMatchObject({ date: DATE, preferredSwell: { minSwellM: 0.5, maxSwellM: 1 } });
    expect(body.spots.map((s) => [s.spotId, s.score, s.scoredFrom, s.best?.at])).toEqual(
      web.entries.map((e) => [e.spotId, Number(e.score!.toFixed(1)), e.source, e.best!.at]),
    );
    expect(body.spots[0]).toMatchObject({ spotId: south.id, score: 4.5, scoredFrom: 'ratings', similarSurfs: 2, forecast: 'ok' });
  });

  it('says when today has no daylight left, and when a date is too far ahead', async () => {
    const { api } = await twoSpots();
    expect((await callTool<Best>(api, 'find_best_spots', { date: '2027-01-07' })).body.spots[0]).toMatchObject({ scoredFrom: 'none', forecast: 'beyond_forecast' });
    api.clock.now = new Date('2026-12-27T08:01:00Z'); // 21:01 there
    const [spot] = (await callTool<Best>(api, 'find_best_spots', { date: DATE })).body.spots;
    expect(spot).toMatchObject({ daylightOver: true });
    expect(spot).not.toHaveProperty('score');
  });

  it('pages', async () => {
    const { api, north, south } = await twoSpots();
    const first = (await callTool<Best>(api, 'find_best_spots', { date: DATE, limit: 1 })).body;
    const second = (await callTool<Best>(api, 'find_best_spots', { date: DATE, limit: 1, cursor: first.nextCursor })).body;
    expect([...first.spots, ...second.spots].map((s) => s.spotId)).toEqual([south.id, north.id]);
    expect(second.nextCursor).toBeUndefined();
  });
});

describe('get_forecast', () => {
  it('scores each spot for each day as the web app does', async () => {
    const { api, location } = await twoSpots();
    const web = (await api.call('GET', `/locations/${location.id}/forecast?from=${DATE}`)).body as LocationForecast;
    const { body, denied } = await callTool<Forecast>(api, 'get_forecast', { locationId: location.id, from: DATE });
    expect(denied).toEqual([]);
    // The web app scores this reply in the browser, with the same function.
    const expected = web.spots.map((spot) => web.days.map((day) => scoreSpot(day.hours, spot.ratings, web.profile, spot.facingDeg)));
    expect(body.spots.map((s) => s.days.map((d) => [d.score, d.bestTime]))).toEqual(
      expected.map((days) => days.map((d) => [Number(d.score!.toFixed(1)), `${String(d.best!.localHour).padStart(2, '0')}:00`])),
    );
    expect(body.days).toHaveLength(7);
    expect(body.days[0]!.hours.map((h) => h.localTime)).toEqual(['06:00', '09:00', '12:00', '15:00', '18:00']);
    expect(body.days[0]!.hours[1]).toMatchObject({ swellHeightM: 0.54 });
  });

  it('stays well under 100 KB for 10 spots, and pages a place with very many', async () => {
    const api = setupApi();
    const location = await api.addLocation();
    for (let i = 0; i < 10; i++) await api.addSpot(location.id, { name: `${i} ${'x'.repeat(75)}` });
    const ten = await callTool<Forecast>(api, 'get_forecast', { locationId: location.id, from: DATE });
    expect(ten.body.spots).toHaveLength(10);
    expect(Buffer.byteLength(JSON.stringify(ten.text))).toBeLessThan(50_000);

    for (let i = 10; i < 120; i++) await api.addSpot(location.id, { name: `${i} ${'x'.repeat(75)}` });
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const { body, isError } = await callTool<Forecast>(api, 'get_forecast', { locationId: location.id, from: DATE, limit: 100, cursor });
      expect(isError).toBe(false);
      for (const { spotId } of body.spots) seen.add(spotId);
      cursor = body.nextCursor;
    } while (cursor);
    expect(seen.size).toBe(120);
  });

  it('gives not_found for a stranger\'s place, as for one that does not exist, and looks nothing up', async () => {
    const { api, location } = await twoSpots();
    api.fetchImpl.mockClear();
    const strangers = await callTool(api, 'get_forecast', { locationId: location.id, from: DATE }, { as: 'u2' });
    const nowhere = await callTool(api, 'get_forecast', { locationId: 'no-such-place', from: DATE }, { as: 'u2' });
    expect(strangers.body).toMatchObject({ error: 'not_found' });
    expect(strangers.text).toBe(nowhere.text);
    expect(api.fetchImpl).not.toHaveBeenCalled();
  });

  it('says what is wrong with a date', async () => {
    const { api, location } = await twoSpots();
    expect((await callTool(api, 'get_forecast', { locationId: location.id, from: '2026-02-30' })).body).toEqual({ error: 'invalid_argument', message: 'Choose a valid date.' });
  });

  it('shares the daily lookup limit with the web app, also with Read only', async () => {
    const { api, location } = await twoSpots();
    await api.db.putItem({ pk: 'AICALLS#u1', sk: 'USAGE#2026-12-25', count: PERSON_DAILY_CALLS, ttl: 1 });
    const { body, denied } = await callTool<Forecast>(api, 'get_forecast', { locationId: location.id, from: DATE });
    expect(denied).toEqual([]);
    expect(body.days[0]!.forecast).toBe('unavailable');
  });
});
