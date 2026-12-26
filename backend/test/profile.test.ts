import type { BestPlaces, LocationForecast } from '@surftracker/surf-core';
import { describe, expect, it } from 'vitest';
import { setupApi } from './support/api';

const DEFAULT = { minSwellM: 0.7, maxSwellM: 1.5 };
const SITES = ['Surfline', 'SwellMap'];
const SMALL = { minSwellM: 0.3, maxSwellM: 0.6 };

describe('GET and PATCH /profile', () => {
  it('gives the intermediate range until the person saves their own', async () => {
    const { call, db } = setupApi();
    expect(await call('GET', '/profile')).toEqual({ status: 200, body: { ...DEFAULT, forecastSites: SITES, isSaved: false } });
    expect(db.items.size).toBe(0);
    expect(await call('PATCH', '/profile', { body: { ...SMALL, sub: 'u2', pk: 'x' } })).toEqual({ status: 200, body: { ...SMALL, forecastSites: SITES, isSaved: true } });
    expect(await call('GET', '/profile')).toEqual({ status: 200, body: { ...SMALL, forecastSites: SITES, isSaved: true } });
    expect(await call('GET', '/profile', { as: 'u2' })).toEqual({ status: 200, body: { ...DEFAULT, forecastSites: SITES, isSaved: false } });
  });

  it('counts the intermediate range as saved once the person has chosen it', async () => {
    const { call } = setupApi();
    await call('PATCH', '/profile', { body: DEFAULT });
    expect(await call('GET', '/profile')).toEqual({ status: 200, body: { ...DEFAULT, forecastSites: SITES, isSaved: true } });
  });

  it('changes one end and keeps the other', async () => {
    const { call } = setupApi();
    await call('PATCH', '/profile', { body: SMALL });
    expect(await call('PATCH', '/profile', { body: { maxSwellM: 2 } })).toEqual({ status: 200, body: { minSwellM: 0.3, maxSwellM: 2, forecastSites: SITES, isSaved: true } });
  });

  it('refuses a bad range with the field and a message, and saves nothing', async () => {
    const { call } = setupApi();
    expect(await call('PATCH', '/profile', { body: { minSwellM: 2 } })).toMatchObject({ status: 400, body: { error: 'validation', field: 'maxSwellM' } });
    expect(await call('PATCH', '/profile', { body: { minSwellM: 0 } })).toMatchObject({ status: 400, body: { field: 'minSwellM' } });
    expect(await call('PATCH', '/profile', { body: ['x'] })).toMatchObject({ status: 400, body: { field: 'body' } });
    expect((await call('GET', '/profile', { as: null })).status).toBe(401);
    expect(await call('GET', '/profile')).toEqual({ status: 200, body: { ...DEFAULT, forecastSites: SITES, isSaved: false } });
  });

  it('keeps the forecast sites apart from the range, so that a new person is still asked for theirs', async () => {
    const { call } = setupApi();
    const forecastSites = ['Windguru'];
    expect(await call('PATCH', '/profile', { body: { forecastSites } })).toEqual({ status: 200, body: { ...DEFAULT, forecastSites, isSaved: false } });
    expect(await call('PATCH', '/profile', { body: SMALL })).toEqual({ status: 200, body: { ...SMALL, forecastSites, isSaved: true } });
    expect(await call('PATCH', '/profile', { body: { forecastSites: [] } })).toEqual({ status: 200, body: { ...SMALL, forecastSites: [], isSaved: true } });
    expect(await call('GET', '/profile')).toEqual({ status: 200, body: { ...SMALL, forecastSites: [], isSaved: true } });
    expect(await call('PATCH', '/profile', { body: { forecastSites: ['A', 'a'] } })).toMatchObject({ status: 400, body: { field: 'forecastSites' } });
    expect(await call('GET', '/profile', { as: 'u2' })).toMatchObject({ body: { forecastSites: SITES } });
  });

  it("scores the person's best places for their own range, and sends it with the forecast", async () => {
    const { call, addLocation, addSpot } = setupApi();
    const ids: Record<string, string> = {};
    for (const as of ['u1', 'u2']) {
      ids[as] = (await addLocation('Omaha', as)).id;
      await addSpot(ids[as], {}, as);
    }
    await call('PATCH', '/profile', { body: SMALL });
    const best = async (as: string) => (await call('GET', '/best?date=2026-12-27', { as })).body as BestPlaces;
    const [mine, theirs] = [await best('u1'), await best('u2')];
    expect([mine.profile, theirs.profile]).toEqual([SMALL, DEFAULT]);
    expect(mine.entries[0]!.score).toBeGreaterThan(theirs.entries[0]!.score!); // The swell is about half a metre.
    const forecast = (await call('GET', `/locations/${ids.u1}/forecast?from=2026-12-27`)).body as LocationForecast;
    expect(forecast.profile).toEqual(SMALL);
  });
});
