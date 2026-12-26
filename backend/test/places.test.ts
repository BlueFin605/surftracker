import type { LocationWithSpots } from '@surftracker/surf-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { locationKey, ratingKey, userPk } from '../src/db';
import { setupApi } from './support/api';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('requests (NFR1)', () => {
  it('refuses a request with no signed-in user, whatever the body claims', async () => {
    const { call, db } = setupApi();
    expect(await call('POST', '/locations', { as: null, body: { name: 'Omaha', sub: 'u1', userId: 'u1' } })).toMatchObject({ status: 401 });
    expect(await call('GET', '/locations', { as: null })).toMatchObject({ status: 401 });
    expect(db.items.size).toBe(0);
  });

  it('answers 404 for an unknown route and 400 for a body that is not JSON', async () => {
    const { call } = setupApi();
    expect((await call('GET', '/nothing')).status).toBe(404);
    expect((await call('GET', '/locations/')).status).toBe(404);
    expect(await call('POST', '/locations', { rawBody: '{' })).toEqual({ status: 400, body: { error: 'invalid_json' } });
  });

  it('hides the detail of an unexpected error but logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { call, db } = setupApi();
    db.queryItems = () => Promise.reject(new Error('secret table name'));
    expect(await call('GET', '/locations')).toEqual({ status: 500, body: { error: 'internal' } });
    expect(log).toHaveBeenCalled();
  });
});

describe('locations (FR2.1, FR5.2)', () => {
  it('adds, lists, renames and deletes a location', async () => {
    const { call, addLocation } = setupApi();
    const created = await addLocation();
    expect(created).toMatchObject({ name: 'Omaha', id: expect.any(String) as string });
    expect(created).not.toHaveProperty('pk');

    const patch = { name: 'Omaha Beach', forecastLinks: [{ site: 'Windguru', url: 'https://example.com/omaha' }], surfcams: [{ name: 'North end', url: 'https://example.com/cam' }] };
    expect(await call('PATCH', `/locations/${created.id}`, { body: patch })).toMatchObject({ status: 200, body: patch });
    const cleared = await call('PATCH', `/locations/${created.id}`, { body: { forecastLinks: null } });
    expect(cleared.body).toMatchObject({ name: 'Omaha Beach', surfcams: patch.surfcams });
    expect(cleared.body).not.toHaveProperty('forecastLinks');

    expect((await call('DELETE', `/locations/${created.id}`)).status).toBe(204);
    expect(await call('GET', '/locations')).toEqual({ status: 200, body: { locations: [] } });
  });

  it('refuses bad input with the field and a message', async () => {
    const { call, addLocation } = setupApi();
    expect(await call('POST', '/locations', { body: { name: '' } })).toMatchObject({ status: 400, body: { error: 'validation', field: 'name' } });
    expect(await call('POST', '/locations', { body: { name: 'Omaha' } })).toMatchObject({ status: 400, body: { error: 'validation', field: 'lat' } });
    const { id } = await addLocation();
    expect(await call('PATCH', `/locations/${id}`, { body: { surfcams: [{ url: 'http://example.com' }] } })).toMatchObject({
      status: 400,
      body: { field: 'surfcams' },
    });
    expect((await call('PATCH', `/locations/${id}`, { body: ['x'] })).status).toBe(400);
  });
});

describe('a location from before links had names', () => {
  it('has its links as forecast sites, and keeps them in a crew and after a change', async () => {
    const { call, db, addLocation } = setupApi();
    const { id } = await addLocation();
    const [pk, sk] = [userPk('u1'), locationKey(userPk('u1'), id).sk];
    await db.putItem({ ...(await db.getItem(pk, sk))!, surflineUrl: 'https://example.com/a', swellmapUrl: 'https://example.com/b' });
    const forecastLinks = [
      { site: 'Surfline', url: 'https://example.com/a' },
      { site: 'SwellMap', url: 'https://example.com/b' },
    ];
    const listed = async () => ((await call('GET', '/locations')).body as { locations: LocationWithSpots[] }).locations[0];
    expect(await listed()).toMatchObject({ forecastLinks });
    expect(await listed()).not.toHaveProperty('surflineUrl');

    await call('POST', '/crew', { body: { name: 'Sam' } });
    expect(await listed()).toMatchObject({ forecastLinks });
    expect((await call('PATCH', `/locations/${id}`, { body: { name: 'Omaha Beach' } })).body).toMatchObject({ name: 'Omaha Beach', forecastLinks });
    expect((await call('PATCH', `/locations/${id}`, { body: { forecastLinks: [] } })).body).not.toHaveProperty('forecastLinks');
    expect(await listed()).not.toHaveProperty('forecastLinks');
  });
});

describe("a new location's first spot", () => {
  const OMAHA_BEACH = { name: ' Omaha ', lat: -36.34, lon: 174.8, forecastLinks: [{ site: 'Windguru', url: 'https://example.com/omaha' }] };

  it('has the name and pin of the location, and the direction given', async () => {
    const { call } = setupApi();
    const { status, body } = await call('POST', '/locations', { body: { ...OMAHA_BEACH, facingDeg: 45 } });
    expect(status).toBe(201);
    const { spots, ...location } = body as LocationWithSpots;
    expect(location).not.toHaveProperty('facingDeg');
    expect(spots).toEqual([
      { id: expect.any(String) as string, locationId: location.id, name: 'Omaha', lat: -36.34, lon: 174.8, facingDeg: 45, createdAt: location.createdAt, updatedAt: location.updatedAt },
    ]);
    expect(await call('GET', '/locations')).toEqual({ status: 200, body: { locations: [body] } });
  });

  it('needs no direction, but refuses one that is not on the compass and then saves nothing', async () => {
    const { call, db } = setupApi();
    expect(await call('POST', '/locations', { body: { ...OMAHA_BEACH, facingDeg: 360 } })).toMatchObject({ status: 400, body: { field: 'facingDeg' } });
    expect(db.items.size).toBe(0);
    const { body } = await call('POST', '/locations', { body: OMAHA_BEACH });
    expect((body as LocationWithSpots).spots[0]).not.toHaveProperty('facingDeg');
  });

  it('is saved with the location or not at all', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { call, db } = setupApi();
    db.transact = () => Promise.reject(new Error('down'));
    expect((await call('POST', '/locations', { body: OMAHA_BEACH })).status).toBe(500);
    expect(db.items.size).toBe(0);
    expect(log).toHaveBeenCalled();
  });

  it('says who added it in a crew', async () => {
    const { call } = setupApi();
    await call('POST', '/crew', { body: { name: 'Sam' } });
    const { addedBy, spots } = (await call('POST', '/locations', { body: OMAHA_BEACH })).body as LocationWithSpots;
    expect(addedBy).toEqual(expect.any(String));
    expect(spots[0]!.addedBy).toBe(addedBy);
  });
});

describe('spots (FR2.2, FR2.3, FR2.5)', () => {
  it('adds, moves and deletes a spot, listed under its location', async () => {
    const { call, addLocation, addSpot } = setupApi();
    const location = await addLocation();
    const spot = await addSpot(location.id, { facingDeg: 45 });
    expect(spot).toMatchObject({ locationId: location.id, lat: -36.34, lon: 174.79, facingDeg: 45 });

    const moved = await call('PATCH', `/spots/${spot.id}`, { body: { lat: -36.35, facingDeg: null, locationId: 'elsewhere' } });
    expect(moved.body).toMatchObject({ lat: -36.35, lon: 174.79, locationId: location.id });
    expect(moved.body).not.toHaveProperty('facingDeg');

    expect(await call('GET', '/locations')).toMatchObject({ body: { locations: [{ name: 'Omaha', spots: [{ id: spot.id, lat: -36.35 }] }] } });
    expect((await call('DELETE', `/spots/${spot.id}`)).status).toBe(204);
    expect(await call('GET', '/locations')).toMatchObject({ body: { locations: [{ spots: [] }] } });
  });

  it('refuses coordinates outside the map, on add and on move', async () => {
    const { call, addLocation, addSpot } = setupApi();
    const { id } = await addLocation();
    const outside = await call('POST', `/locations/${id}/spots`, { body: { name: 'X', lat: 91, lon: 0 } });
    expect(outside).toMatchObject({ status: 400, body: { field: 'lat', message: 'Latitude must be a number between -90 and 90.' } });
    const spot = await addSpot(id);
    expect(await call('PATCH', `/spots/${spot.id}`, { body: { lon: -181 } })).toMatchObject({ status: 400, body: { field: 'lon' } });
  });
});

describe("another person's records (FR1.2)", () => {
  it('are not listed and look exactly like records that do not exist', async () => {
    const { call, addLocation, addSpot } = setupApi();
    const location = await addLocation();
    const spot = await addSpot(location.id);
    const other = { as: 'u2' };
    expect(await call('GET', '/locations', other)).toEqual({ status: 200, body: { locations: [] } });
    const attempts = [
      await call('PATCH', `/locations/${location.id}`, { ...other, body: { name: 'Mine' } }),
      await call('DELETE', `/locations/${location.id}?confirm=true`, other),
      await call('POST', `/locations/${location.id}/spots`, { ...other, body: { name: 'X', lat: 0, lon: 0 } }),
      await call('PATCH', `/spots/${spot.id}`, { ...other, body: { name: 'Mine' } }),
      await call('DELETE', `/spots/${spot.id}?confirm=true`, other),
      await call('PATCH', '/locations/never-existed', { ...other, body: { name: 'X' } }),
    ];
    for (const attempt of attempts) expect(attempt).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(await call('GET', '/locations')).toMatchObject({ body: { locations: [{ name: 'Omaha', spots: [{ name: 'North end' }] }] } });
  });
});

describe('deleting with ratings (FR2.4)', () => {
  it('asks first with the number of ratings, then deletes them too', async () => {
    const { call, db, addLocation, addSpot } = setupApi();
    const location = await addLocation();
    const [north, south] = [await addSpot(location.id), await addSpot(location.id, { name: 'South end' })];
    const elsewhere = await addSpot((await addLocation('Piha')).id);
    for (const [i, spot] of [north, south, south, elsewhere].entries()) {
      await db.putItem({ ...ratingKey('u1', `r${i}`), id: `r${i}`, spotId: spot.id, locationId: spot.locationId });
    }

    expect(await call('DELETE', `/spots/${south.id}`)).toMatchObject({ status: 409, body: { error: 'confirm_required', ratingCount: 2 } });
    expect(await call('DELETE', `/locations/${location.id}`)).toMatchObject({ status: 409, body: { ratingCount: 3 } });
    expect(await call('DELETE', `/locations/${location.id}?confirm=yes`)).toMatchObject({ status: 409 });

    expect((await call('DELETE', `/spots/${south.id}?confirm=true`)).status).toBe(204);
    expect((await call('DELETE', `/locations/${location.id}?confirm=true`)).status).toBe(204);
    const left = [...db.items.values()].filter((i) => /^(LOC|SPOT|RATING)#/.test(i.sk));
    expect(left.map((i) => i.sk.split('#')[0]).sort()).toEqual(['LOC', 'RATING', 'SPOT']);
  });
});
