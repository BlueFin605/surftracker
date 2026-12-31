/** The store the MCP server reads through: it shows what the web app shows, and never writes. */
import type { Invite, LocationWithSpots, SurfLog } from '@surftracker/surf-core';
import { describe, expect, it, vi } from 'vitest';
import { openReadStore } from '../src/crew';
import { listPlaces, surfLog } from '../src/views';
import { setupApi } from './support/api';

type Api = ReturnType<typeof setupApi>;

/** `u1` is Dean, `u2` is Sam. Each has a place and a surf logged there. */
async function twoPeople() {
  const api = setupApi();
  const logSurf = async (as: string, place: string) => {
    const location = await api.addLocation(place, as);
    const spot = await api.addSpot(location.id, { name: `${place} bar` }, as);
    return { location, spot, rating: await api.addRating(spot.id, {}, as) };
  };
  return { ...api, dean: await logSurf('u1', 'Omaha'), sam: await logSurf('u2', 'Piha') };
}

/** Dean starts a crew and makes a link for it. */
async function deansCrew(api: Api): Promise<string> {
  await api.call('POST', '/crew', { as: 'u1', body: { name: 'Dean' } });
  return ((await api.call('POST', '/crew/invites', { as: 'u1' })).body as Invite).invite;
}

const join = (api: Api, invite: string) => api.call('POST', '/crew/join', { as: 'u2', body: { invite, name: 'Sam' } });

async function joinSam(api: Api): Promise<number | undefined> {
  return (await join(api, await deansCrew(api))).status;
}

/** Sam's join stops part way: Sam is in the crew, and their places are not yet copied to it. */
async function joinSamPartWay(api: Api): Promise<void> {
  const invite = await deansCrew(api);
  const putItem = api.db.putItem;
  api.db.putItem = async (item, onlyIf) => {
    if (item.sk.startsWith('LOC#')) throw new Error('stopped');
    return putItem(item, onlyIf);
  };
  // The API answers 500 and logs the error; the join itself is already saved.
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect((await join(api, invite)).status).toBe(500);
  log.mockRestore();
  api.db.putItem = putItem;
}

const table = (api: Api): string => JSON.stringify([...api.db.items].sort(([a], [b]) => a.localeCompare(b)));

/** Leaves Dean's own join half done, by putting back what `finishJoining` removes. */
async function unfinish(api: Api, sub: string): Promise<void> {
  const item = (await api.db.getItem(`MEMBER#${sub}`, 'CREW'))!;
  await api.db.putItem({ ...item, toDo: { added: { locations: [], spots: [] }, moves: {} } });
}

describe('the read store', () => {
  it('shows a person in no crew their own places and surfs', async () => {
    const api = await twoPeople();
    const store = await openReadStore(api.db, 'u1');
    expect(await listPlaces(store)).toMatchObject([{ name: 'Omaha', spots: [{ name: 'Omaha bar' }] }]);
    expect(await surfLog(store)).toEqual({ ratings: [api.dean.rating], crewRatings: [] });
    expect(store.leftOut).toEqual([]);
  });

  it('shows a crew member the same as the web API does', async () => {
    const api = await twoPeople();
    expect(await joinSam(api)).toBe(201);
    const store = await openReadStore(api.db, 'u1');
    const web = async (path: string) => (await api.call('GET', path, { as: 'u1' })).body;
    expect(await listPlaces(store)).toEqual(((await web('/locations')) as { locations: LocationWithSpots[] }).locations);
    expect(await surfLog(store)).toEqual((await web('/ratings')) as SurfLog);
    expect((await surfLog(store, api.sam.location.id)).crewRatings).toMatchObject([{ id: api.sam.rating.id, by: { name: 'Sam' } }]);
    expect(store.leftOut).toEqual([]);
  });

  it('tells a person whose own join is unfinished to open Surf Tracker, and writes nothing', async () => {
    const api = await twoPeople();
    await joinSamPartWay(api);
    const before = table(api);
    await expect(openReadStore(api.db, 'u2')).rejects.toMatchObject({
      code: 'join_unfinished',
      details: { message: expect.stringContaining('Open Surf Tracker') },
    });
    expect(table(api)).toBe(before);
  });

  it('leaves out a crewmate whose join is unfinished, names them, and writes nothing', async () => {
    const api = await twoPeople();
    await joinSamPartWay(api);
    const before = table(api);
    const store = await openReadStore(api.db, 'u1');
    expect(store.leftOut).toMatchObject([{ name: 'Sam' }]);
    expect((await listPlaces(store)).map((l) => l.name)).toEqual(['Omaha']);
    expect((await surfLog(store)).crewRatings).toEqual([]);
    await expect(store.crewRating(api.sam.rating.id)).rejects.toMatchObject({ status: 404 });
    expect(table(api)).toBe(before);
  });

  it('writes nothing whatever is read, with both joins half done', async () => {
    const api = await twoPeople();
    await joinSamPartWay(api);
    await unfinish(api, 'u1');
    const before = table(api);
    await expect(openReadStore(api.db, 'u1')).rejects.toMatchObject({ code: 'join_unfinished' });
    await expect(openReadStore(api.db, 'u2')).rejects.toMatchObject({ code: 'join_unfinished' });
    expect(table(api)).toBe(before);
  });

  it('gives nothing of a crew to a membership that names someone else', async () => {
    const api = await twoPeople();
    await joinSam(api);
    const theirs = (await api.db.getItem('MEMBER#u1', 'CREW'))!;
    await api.db.putItem({ ...theirs, pk: 'MEMBER#u3', toDo: { added: { locations: [], spots: [] }, moves: {} } });
    const before = table(api);
    const store = await openReadStore(api.db, 'u3');
    expect(await listPlaces(store)).toEqual([]);
    expect(await surfLog(store)).toEqual({ ratings: [], crewRatings: [] });
    expect(store.leftOut).toEqual([]);
    expect(table(api)).toBe(before);
  });

  it('reads a rating day without keeping one, and offers no way to write', async () => {
    const api = await twoPeople();
    await joinSam(api);
    // As if the day could not be looked up when the surf was logged.
    const days = [...api.db.items].filter(([, item]) => item.sk.startsWith('RATINGDAY#'));
    expect(days).toHaveLength(2);
    for (const [key] of days) api.db.items.delete(key);
    const before = table(api);
    const store = await openReadStore(api.db, 'u1');
    expect(await store.ratingDay(await store.rating(api.dean.rating.id))).toBeUndefined();
    expect((await store.crewRating(api.sam.rating.id)).day).toBeUndefined();
    await store.location(api.dean.location.id);
    await store.spot(api.sam.spot.id);
    await store.profile();
    await store.savedPreferences();
    expect(table(api)).toBe(before);
    expect(Object.keys(store).sort()).toEqual(
      ['crewRating', 'crewRatings', 'leftOut', 'location', 'locations', 'profile', 'rating', 'ratingDay', 'ratingIfAny', 'ratings', 'savedPreferences', 'spot', 'spots'],
    );
  });
});
