import type { Rating } from '@surftracker/surf-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
    const body = { spotId: spot.id, at: AT, sizeFit: 2, quality: 5, note: 'Glassy', surflineRating: 'Fair', swellmapRating: '7' };
    const saved = await call('POST', '/ratings', { body });
    expect(saved).toMatchObject({
      status: 201,
      body: { ...body, at: '2025-01-14T20:00:00.000Z', locationId: location.id, lookedUp: LOOKED_UP, corrections: {} },
    });
  });

  it('never takes looked-up values, the owner or the location from the request (NFR1)', async () => {
    const { call, spot, location, db } = await withSpot();
    const body = { spotId: spot.id, at: AT, sizeFit: 2, quality: 5, lookedUp: { swellHeightM: 9 }, sub: 'u2', pk: 'USER#u2', locationId: 'x', id: 'x' };
    const saved = (await call('POST', '/ratings', { body })).body as Rating;
    expect(saved).toMatchObject({ lookedUp: LOOKED_UP, locationId: location.id });
    expect(saved.id).not.toBe('x');
    expect([...db.items.values()].find((i) => i.sk === `RATING#${saved.id}`)?.pk).toBe('USER#u1');
  });

  it('refuses a future time, a missing score and an unknown spot', async () => {
    const { call, spot } = await withSpot();
    const good = { spotId: spot.id, at: AT, sizeFit: 2, quality: 5 };
    expect(await call('POST', '/ratings', { body: { ...good, at: '2026-12-25T08:00:01Z' } })).toMatchObject({ status: 400, body: { field: 'at' } });
    expect(await call('POST', '/ratings', { body: { ...good, quality: undefined } })).toMatchObject({ status: 400, body: { field: 'quality' } });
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

describe('saving when the lookup fails (FR4.5, NFR5)', () => {
  it('still saves, keeps what was typed in, and leaves the rest missing', async () => {
    const { call, spot } = await withSpot(vi.fn<typeof fetch>(() => Promise.reject(new Error('down'))));
    const saved = await call('POST', '/ratings', { body: { spotId: spot.id, at: AT, sizeFit: 2, quality: 5, corrections: { swellHeightM: 1.1 } } });
    expect(saved).toMatchObject({ status: 201, body: { lookedUp: {}, corrections: { swellHeightM: 1.1 } } });
    expect(await call('GET', '/ratings')).toMatchObject({ status: 200, body: { ratings: [{ quality: 5 }] } });
  });
});

describe('editing and deleting (FR3.4, FR4.3)', () => {
  it('keeps the looked-up value beside the correction', async () => {
    const { call, spot, addRating, fetchImpl } = await withSpot();
    const { id } = await addRating(spot.id);
    const calls = fetchImpl.mock.calls.length;
    const edited = await call('PATCH', `/ratings/${id}`, { body: { quality: 1, corrections: { swellHeightM: 1.5 }, lookedUp: {} } });
    expect(edited).toMatchObject({ status: 200, body: { quality: 1, sizeFit: 3, lookedUp: LOOKED_UP, corrections: { swellHeightM: 1.5 } } });
    expect(fetchImpl).toHaveBeenCalledTimes(calls);
  });

  it('keeps a rating made before sizes were scored for fit, and takes a new size for it', async () => {
    const { call, spot, addRating, db } = await withSpot();
    const { id } = await addRating(spot.id);
    const saved = [...db.items.values()].find((item) => item.id === id)!;
    delete saved.sizeFit;
    saved.size = 4;
    expect(await call('GET', '/ratings')).toMatchObject({ status: 200, body: { ratings: [{ id, quality: 4 }] } });
    expect(await call('PATCH', `/ratings/${id}`, { body: { quality: 5 } })).toMatchObject({ status: 400, body: { field: 'sizeFit' } });
    const scored = await call('PATCH', `/ratings/${id}`, { body: { sizeFit: 9 } });
    expect(scored).toMatchObject({ status: 200, body: { sizeFit: 9, quality: 4 } });
    expect(scored.body).not.toHaveProperty('size');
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
    expect((await call('PATCH', `/ratings/${id}`, { as: 'u2', body: { quality: 1 } })).status).toBe(404);
    expect((await call('DELETE', `/ratings/${id}`, { as: 'u2' })).status).toBe(404);
    expect((await call('DELETE', `/ratings/${id}`)).status).toBe(204);
    expect((await call('DELETE', `/ratings/${id}`)).status).toBe(404);
  });
});

describe('GET /conditions (FR4.2)', () => {
  it('fills in the conditions for a location and time', async () => {
    const { call, location } = await withSpot();
    expect(await call('GET', `/conditions?locationId=${location.id}&at=${AT}`)).toEqual({ status: 200, body: { status: 'ok', conditions: LOOKED_UP } });
  });

  it("refuses a bad time, a missing location and another person's location", async () => {
    const { call, location } = await withSpot();
    expect(await call('GET', `/conditions?locationId=${location.id}&at=soon`)).toMatchObject({ status: 400, body: { field: 'at' } });
    expect((await call('GET', `/conditions?at=${AT}`)).status).toBe(404);
    expect((await call('GET', `/conditions?locationId=${location.id}&at=${AT}`, { as: 'u2' })).status).toBe(404);
  });
});
