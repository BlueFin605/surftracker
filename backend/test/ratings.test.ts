import type { ForecastDay, Rating } from '@surftracker/surf-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ratingKey } from '../src/db';
import { setupApi } from './support/api';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

const AT = '2025-01-14T20:00:00Z'; // 09:00 at Omaha on a day with saved conditions
const LOOKED_UP = { swellHeightM: 0.2, swellDirectionDeg: 26, swellPeriodS: 9.85, windSpeedKmh: 13.2, windDirectionDeg: 217 };

async function withSpot(...args: Parameters<typeof setupApi>) {
  const api = setupApi(...args);
  const location = await api.addLocation();
  const spot = await api.addSpot(location.id);
  return { ...api, location, spot };
}

describe('saving a rating (FR3.1, FR3.2, FR3.5, FR4.1, FR5.1)', () => {
  it('stores the scores, the note, the site ratings and the conditions the server looked up', async () => {
    const { call, spot, location } = await withSpot();
    const body = { spotId: spot.id, at: AT, size: 2, breaking: 5, note: 'Glassy', worthTrip: 4, siteRatings: [{ site: 'Windguru', rating: 'Fair' }] };
    const saved = await call('POST', '/ratings', { body });
    expect(saved).toMatchObject({
      status: 201,
      body: { ...body, at: '2025-01-14T20:00:00.000Z', locationId: location.id, lookedUp: LOOKED_UP, corrections: {} },
    });
  });

  it('shows the site ratings of a surf from before they had names, and keeps them after a change', async () => {
    const { call, db, spot, addRating } = await withSpot();
    const { id } = await addRating(spot.id);
    const { pk, sk } = ratingKey('u1', id);
    await db.putItem({ ...(await db.getItem(pk, sk))!, surflineRating: 'Fair', swellmapRating: '7' });
    const siteRatings = [
      { site: 'Surfline', rating: 'Fair' },
      { site: 'SwellMap', rating: '7' },
    ];
    const listed = async () => ((await call('GET', '/ratings')).body as { ratings: Rating[] }).ratings[0];
    expect(await listed()).toMatchObject({ siteRatings });
    expect(await listed()).not.toHaveProperty('surflineRating');
    await call('PATCH', `/ratings/${id}`, { body: { note: 'Glassy' } });
    expect(await listed()).toMatchObject({ note: 'Glassy', siteRatings });
    await call('PATCH', `/ratings/${id}`, { body: { siteRatings: null } });
    expect(await listed()).not.toHaveProperty('siteRatings');
  });

  it('never takes looked-up values, the owner or the location from the request (NFR1)', async () => {
    const { call, spot, location, db } = await withSpot();
    const body = { spotId: spot.id, at: AT, size: 2, breaking: 5, worthTrip: 4, lookedUp: { swellHeightM: 9 }, sub: 'u2', pk: 'USER#u2', locationId: 'x', id: 'x' };
    const saved = (await call('POST', '/ratings', { body })).body as Rating;
    expect(saved).toMatchObject({ lookedUp: LOOKED_UP, locationId: location.id });
    expect(saved.id).not.toBe('x');
    expect([...db.items.values()].find((i) => i.sk === `RATING#${saved.id}`)?.pk).toBe('USER#u1');
  });

  it('refuses a future time, a missing score and an unknown spot', async () => {
    const { call, spot } = await withSpot();
    const good = { spotId: spot.id, at: AT, size: 2, breaking: 5, worthTrip: 4 };
    expect(await call('POST', '/ratings', { body: { ...good, at: '2026-12-25T08:00:01Z' } })).toMatchObject({ status: 400, body: { field: 'at' } });
    expect(await call('POST', '/ratings', { body: { ...good, breaking: undefined } })).toMatchObject({ status: 400, body: { field: 'breaking' } });
    expect((await call('POST', '/ratings', { body: { ...good, spotId: 'nope' } })).status).toBe(404);
    expect((await call('POST', '/ratings', { body: good, as: 'u2' })).status).toBe(404);
  });

  it('keeps several ratings for one day at different times and spots (FR3.3)', async () => {
    const { call, spot, location, addSpot, addRating } = await withSpot();
    const south = await addSpot(location.id, { name: 'South end' });
    await addRating(spot.id, { at: '2025-01-14T19:00:00Z' });
    await addRating(spot.id, { at: '2025-01-15T03:00:00Z' });
    await addRating(south.id, { at: '2025-01-14T22:00:00Z' });
    const { body } = await call('GET', `/ratings?locationId=${location.id}`);
    expect((body as { ratings: Rating[] }).ratings.map((r) => r.at)).toEqual([
      '2025-01-15T03:00:00.000Z',
      '2025-01-14T22:00:00.000Z',
      '2025-01-14T19:00:00.000Z',
    ]);
  });
});

describe('whether it was worth the trip', () => {
  const listed = async (api: Awaited<ReturnType<typeof withSpot>>) => ((await api.call('GET', '/ratings')).body as { ratings: Rating[] }).ratings[0]!;

  it('is stored and returned', async () => {
    const api = await withSpot();
    const saved = await api.call('POST', '/ratings', { body: { spotId: api.spot.id, at: AT, size: 2, breaking: 5, worthTrip: 4 } });
    expect(saved).toMatchObject({ status: 201, body: { worthTrip: 4 } });
    expect(await listed(api)).toMatchObject({ worthTrip: 4 });
  });

  it('is required when logging a surf', async () => {
    const api = await withSpot();
    const body = { spotId: api.spot.id, at: AT, size: 2, breaking: 5 };
    for (const worthTrip of [undefined, null]) {
      expect(await api.call('POST', '/ratings', { body: { ...body, worthTrip } })).toMatchObject({ status: 400, body: { field: 'worthTrip' } });
    }
    expect((await api.call('GET', '/ratings')).body).toMatchObject({ ratings: [] });
  });

  it('can still be read on a rating from before it was asked, which needs it to be changed', async () => {
    const api = await withSpot();
    const { id } = await api.addUnanswered(api.spot.id);
    expect(await listed(api)).not.toHaveProperty('worthTrip');
    const patch = (body: object) => api.call('PATCH', `/ratings/${id}`, { body });
    expect(await patch({ note: 'Glassy' })).toMatchObject({ status: 400, body: { field: 'worthTrip' } });
    expect(await patch({ note: 'Glassy', worthTrip: 2 })).toMatchObject({ status: 200, body: { note: 'Glassy', worthTrip: 2 } });
  });

  it('is changed by a PATCH, kept when left out, and never cleared', async () => {
    const api = await withSpot();
    const { id } = await api.addRating(api.spot.id, { worthTrip: 2 });
    const patch = (body: object) => api.call('PATCH', `/ratings/${id}`, { body });
    expect(await patch({ note: 'Glassy' })).toMatchObject({ status: 200, body: { worthTrip: 2 } });
    expect(await patch({ worthTrip: 5 })).toMatchObject({ status: 200, body: { worthTrip: 5 } });
    expect(await patch({ worthTrip: null })).toMatchObject({ status: 400, body: { field: 'worthTrip' } });
    expect(await listed(api)).toMatchObject({ worthTrip: 5, note: 'Glassy' });
  });

  it('is refused outside 1 to 5, on saving and on changing', async () => {
    const api = await withSpot();
    const body = { spotId: api.spot.id, at: AT, size: 2, breaking: 5, worthTrip: 6 };
    expect(await api.call('POST', '/ratings', { body })).toMatchObject({ status: 400, body: { field: 'worthTrip' } });
    const { id } = await api.addRating(api.spot.id, { worthTrip: 3 });
    expect(await api.call('PATCH', `/ratings/${id}`, { body: { worthTrip: 0 } })).toMatchObject({ status: 400, body: { field: 'worthTrip' } });
    expect(await listed(api)).toMatchObject({ worthTrip: 3 });
  });
});

describe('saving when the lookup fails (FR4.5, NFR5)', () => {
  it('still saves, keeps what was typed in, and leaves the rest missing', async () => {
    const { call, spot } = await withSpot(vi.fn<typeof fetch>(() => Promise.reject(new Error('down'))));
    const saved = await call('POST', '/ratings', { body: { spotId: spot.id, at: AT, size: 2, breaking: 5, worthTrip: 4, corrections: { swellHeightM: 1.1 } } });
    expect(saved).toMatchObject({ status: 201, body: { lookedUp: {}, corrections: { swellHeightM: 1.1 } } });
    expect(await call('GET', '/ratings')).toMatchObject({ status: 200, body: { ratings: [{ breaking: 5 }] } });
  });
});

describe('editing and deleting (FR3.4, FR4.3)', () => {
  it('keeps the looked-up value beside the correction', async () => {
    const { call, spot, addRating, fetchImpl } = await withSpot();
    const { id } = await addRating(spot.id);
    const calls = fetchImpl.mock.calls.length;
    const edited = await call('PATCH', `/ratings/${id}`, { body: { breaking: 1, corrections: { swellHeightM: 1.5 }, lookedUp: {} } });
    expect(edited).toMatchObject({ status: 200, body: { breaking: 1, size: 5, lookedUp: LOOKED_UP, corrections: { swellHeightM: 1.5 } } });
    expect(fetchImpl).toHaveBeenCalledTimes(calls);
  });

  it("uses the location's conditions, so changing the spot looks nothing up", async () => {
    const { call, location, spot, addSpot, addRating, fetchImpl } = await withSpot();
    const far = await addSpot(location.id, { name: 'Far end', lat: 10, lon: 10 });
    const { id } = await addRating(spot.id);
    const moved = await call('PATCH', `/ratings/${id}`, { body: { spotId: far.id } });
    expect(moved.body).toMatchObject({ spotId: far.id, lookedUp: LOOKED_UP });
    await addRating(far.id);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[0]![0])).toContain('latitude=-36.34');
  });

  it('looks the conditions up again when the time changes, and refuses a future one', async () => {
    const { call, spot, addRating } = await withSpot();
    const { id } = await addRating(spot.id);
    const moved = await call('PATCH', `/ratings/${id}`, { body: { at: '2025-01-15T03:00:00Z' } });
    expect(moved.body).toMatchObject({ lookedUp: { swellHeightM: 0.18, windSpeedKmh: 9.1 } });
    expect(await call('PATCH', `/ratings/${id}`, { body: { at: '2027-01-01T00:00:00Z' } })).toMatchObject({ status: 400, body: { field: 'at' } });
  });

  it("deletes a rating, and never another person's", async () => {
    const { call, spot, addRating } = await withSpot();
    const { id } = await addRating(spot.id);
    expect((await call('PATCH', `/ratings/${id}`, { as: 'u2', body: { breaking: 1 } })).status).toBe(404);
    expect((await call('DELETE', `/ratings/${id}`, { as: 'u2' })).status).toBe(404);
    expect((await call('DELETE', `/ratings/${id}`)).status).toBe(204);
    expect((await call('DELETE', `/ratings/${id}`)).status).toBe(404);
  });
});

describe('the whole day kept with a rating', () => {
  const dayOf = async (api: Awaited<ReturnType<typeof withSpot>>, id: string) => {
    const reply = await api.call('GET', `/ratings/${id}/day`);
    expect(reply.status).toBe(200);
    return reply.body as ForecastDay;
  };
  const savedDays = (api: Awaited<ReturnType<typeof withSpot>>) => [...api.db.items.values()].filter((i) => i.sk.startsWith('RATINGDAY#'));
  const YEARS_LATER = new Date('2031-01-01T00:00:00Z');

  it('still shows every hour years later without looking anything up', async () => {
    const api = await withSpot();
    const { id } = await api.addRating(api.spot.id, { at: AT });
    const calls = api.fetchImpl.mock.calls.length;
    api.clock.now = YEARS_LATER;
    const day = await dayOf(api, id);
    expect(day).toMatchObject({ date: '2025-01-15', status: 'ok' });
    expect(day.hours.map((h) => h.localHour)).toEqual(Array.from({ length: 24 }, (_, i) => i));
    expect(day.hours[9]).toMatchObject({ at: '2025-01-14T20:00:00.000Z', conditions: LOOKED_UP });
    expect(api.fetchImpl).toHaveBeenCalledTimes(calls);
  });

  it('leaves the day out of the list, so the log stays small', async () => {
    const api = await withSpot();
    await api.addRating(api.spot.id);
    const { body } = await api.call('GET', '/ratings');
    expect((body as { ratings: object[] }).ratings).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain('localHour');
  });

  it('changes with the time, and is left alone by other edits', async () => {
    const api = await withSpot();
    const { id } = await api.addRating(api.spot.id, { at: AT });
    const [before] = savedDays(api);
    await api.call('PATCH', `/ratings/${id}`, { body: { breaking: 1 } });
    expect(savedDays(api)).toEqual([before]);
    api.fetchImpl.mockImplementation(() => Promise.reject(new Error('down')));
    await api.call('PATCH', `/ratings/${id}`, { body: { at: '2024-06-01T00:00:00Z' } });
    expect(await dayOf(api, id)).toEqual({ date: '2024-06-01', status: 'unavailable', hours: [] }); // Better none than the wrong day.
  });

  it('is found and kept on opening when the lookup had failed', async () => {
    const working = setupApi().fetchImpl;
    const api = await withSpot(vi.fn<typeof fetch>(() => Promise.reject(new Error('down'))));
    const { id } = await api.addRating(api.spot.id, { at: AT });
    expect(await dayOf(api, id)).toEqual({ date: '2025-01-15', status: 'unavailable', hours: [] });
    expect(savedDays(api)).toEqual([]);
    api.fetchImpl.mockImplementation(working);
    expect((await dayOf(api, id)).hours).toHaveLength(24);
    expect(savedDays(api)).toHaveLength(1);
  });

  it('survives an edit during an outage, even when the surf itself was saved during one', async () => {
    const working = setupApi().fetchImpl;
    const down = () => Promise.reject(new Error('down'));
    const api = await withSpot(vi.fn<typeof fetch>(down));
    const { id } = await api.addRating(api.spot.id, { at: AT });
    api.fetchImpl.mockImplementation(working);
    await dayOf(api, id);
    const [kept] = savedDays(api);
    expect(kept).toBeDefined();
    api.fetchImpl.mockImplementation(down);
    api.clock.now = YEARS_LATER; // Nothing is left in the cache to look it up from.
    expect((await api.call('PATCH', `/ratings/${id}`, { body: { breaking: 1 } })).status).toBe(200);
    expect(savedDays(api)).toEqual([kept]);
  });

  it('is never the wrong day when the time changes while the day is being looked up', async () => {
    const working = setupApi().fetchImpl;
    const api = await withSpot(vi.fn<typeof fetch>(() => Promise.reject(new Error('down'))));
    api.clock.now = new Date('2026-12-27T08:00:00Z');
    const { id } = await api.addRating(api.spot.id, { at: AT });
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    api.fetchImpl.mockImplementation(async (...args) => {
      if (String(args[0]).includes('2025-01-15')) await released;
      return working(...args);
    });
    const slow = dayOf(api, id);
    await vi.waitFor(() => expect(api.fetchImpl.mock.calls.some(([url]) => String(url).includes('2025-01-15'))).toBe(true));
    await api.call('PATCH', `/ratings/${id}`, { body: { at: '2026-12-25T20:00:00Z' } });
    release();
    await slow;
    expect(await dayOf(api, id)).toMatchObject({ date: '2026-12-26', status: 'ok' });
  });

  it('is never the wrong day when changing the time fails half way', async () => {
    const api = await withSpot();
    const { id } = await api.addRating(api.spot.id, { at: AT });
    const putItem = api.db.putItem.bind(api.db);
    api.clock.now = new Date('2026-12-27T08:00:00Z');
    const put = vi
      .spyOn(api.db, 'putItem')
      .mockImplementation((item, ...rest) => (item.sk.startsWith('RATING#') ? Promise.reject(new Error('db')) : putItem(item, ...rest)));
    await api.call('PATCH', `/ratings/${id}`, { body: { at: '2026-12-25T20:00:00Z' } }).catch(() => undefined);
    put.mockRestore();
    expect((await dayOf(api, id)).date).toBe('2025-01-15');
  });

  it('is replaced when the time or the location changes', async () => {
    const api = await withSpot();
    api.clock.now = new Date('2026-12-27T08:00:00Z');
    const { id } = await api.addRating(api.spot.id, { at: AT });
    await api.call('PATCH', `/ratings/${id}`, { body: { at: '2026-12-25T20:00:00Z' } });
    expect(savedDays(api)).toMatchObject([{ at: '2026-12-25T20:00:00.000Z', day: { date: '2026-12-26' } }]);
    const elsewhere = await api.addLocation();
    const spot = await api.addSpot(elsewhere.id);
    await api.call('PATCH', `/ratings/${id}`, { body: { spotId: spot.id } });
    expect(savedDays(api)).toMatchObject([{ locationId: elsewhere.id, day: { date: '2026-12-26' } }]);
  });

  it('never stops a surf from being saved or changed when it cannot be kept', async () => {
    const api = await withSpot();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const putItem = api.db.putItem.bind(api.db);
    vi.spyOn(api.db, 'putItem').mockImplementation((item, ...rest) =>
      item.sk.startsWith('RATINGDAY#') ? Promise.reject(new Error('db')) : putItem(item, ...rest),
    );
    const { id } = await api.addRating(api.spot.id, { at: AT });
    expect((await api.call('PATCH', `/ratings/${id}`, { body: { at: '2025-01-14T21:00:00Z' } })).status).toBe(200);
    expect(error).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it('is still shown when it cannot be kept', async () => {
    const api = await withSpot();
    const { id } = await api.addRating(api.spot.id, { at: AT });
    const [day] = savedDays(api);
    await api.db.deleteItem(day!.pk, day!.sk);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const put = vi.spyOn(api.db, 'putItem').mockRejectedValue(new Error('db'));
    expect((await dayOf(api, id)).hours).toHaveLength(24);
    expect(error).toHaveBeenCalled();
    put.mockRestore();
    error.mockRestore();
  });

  it('is not kept without its wind, so a short outage does not leave it half empty for good', async () => {
    const working = setupApi().fetchImpl;
    const noWind = vi.fn<typeof fetch>((url, init) => (String(url).includes('marine') ? working(url, init) : Promise.reject(new Error('down'))));
    const api = await withSpot(noWind);
    const { id } = await api.addRating(api.spot.id, { at: AT });
    expect(savedDays(api)).toEqual([]);
    api.fetchImpl.mockImplementation(working);
    expect((await dayOf(api, id)).hours[9]?.conditions).toMatchObject(LOOKED_UP);
  });

  it("goes with its rating or location, and is never another person's to read", async () => {
    const api = await withSpot();
    const first = await api.addRating(api.spot.id);
    await api.addRating(api.spot.id);
    expect((await api.call('GET', `/ratings/${first.id}/day`, { as: 'u2' })).status).toBe(404);
    await api.call('DELETE', `/ratings/${first.id}`);
    expect(savedDays(api)).toHaveLength(1);
    expect((await api.call('GET', `/ratings/${first.id}/day`)).status).toBe(404);
    expect((await api.call('DELETE', `/locations/${api.location.id}?confirm=true`)).status).toBe(204);
    expect(savedDays(api)).toEqual([]);
  });
});

describe('GET /conditions (FR4.2)', () => {
  it('fills in the conditions for a location and time', async () => {
    const { call, location } = await withSpot();
    expect(await call('GET', `/conditions?locationId=${location.id}&at=${AT}`)).toMatchObject({
      status: 200,
      body: { status: 'ok', conditions: LOOKED_UP, day: { date: '2025-01-15', status: 'ok' } },
    });
  });

  it("refuses a bad time, a missing location and another person's location", async () => {
    const { call, location } = await withSpot();
    expect(await call('GET', `/conditions?locationId=${location.id}&at=soon`)).toMatchObject({ status: 400, body: { field: 'at' } });
    expect((await call('GET', `/conditions?at=${AT}`)).status).toBe(404);
    expect((await call('GET', `/conditions?locationId=${location.id}&at=${AT}`, { as: 'u2' })).status).toBe(404);
  });
});
