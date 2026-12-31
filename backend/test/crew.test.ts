import type { BestPlaces, Crew, ForecastDay, Invite, InviteDetails, Location, LocationForecast, LocationWithSpots, PlaceMatches, Spot, SurfLog } from '@surftracker/surf-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_INVITES, MAX_MEMBERS } from '../src/crew';
import { setupApi } from './support/api';

afterEach(() => {
  vi.restoreAllMocks();
});

type Api = ReturnType<typeof setupApi>;
const DAY_MS = 86_400_000;
const NOT_FOUND = { status: 404, body: { error: 'not_found' } };
const YEARS_LATER = new Date('2031-01-01T00:00:00Z');

/** The API with short ways to do what people do in a crew. `u1` is Dean, `u2` is Sam, `u3` is Alex. */
function setup() {
  const api = setupApi();
  const crewOf = async (as: string) => ((await api.call('GET', '/crew', { as })).body as { crew: Crew | null }).crew;
  const start = (as = 'u1', name = 'Dean') => api.call('POST', '/crew', { as, body: { name } });
  const invite = async (as = 'u1') => ((await api.call('POST', '/crew/invites', { as })).body as Invite).invite;
  const join = (link: string, as = 'u2', name = 'Sam', matches?: PlaceMatches) => api.call('POST', '/crew/join', { as, body: { invite: link, name, matches } });
  const remove = async (name: string, as: string) => api.call('DELETE', `/crew/members/${(await crewOf(as))?.members.find((m) => m.name === name)?.id}`, { as });
  const places = async (as: string) => ((await api.call('GET', '/locations', { as })).body as { locations: LocationWithSpots[] }).locations;
  const log = async (as: string) => (await api.call('GET', '/ratings', { as })).body as SurfLog;
  const names = async (as: string) => (await places(as)).map((l) => [l.name, l.spots.map((s) => s.name)]);
  return { ...api, crewOf, start, invite, join, remove, places, log, names };
}

async function place(api: Pick<Api, 'addLocation' | 'addSpot'>, as: string, name: string, spotName: string, over: object = {}): Promise<{ location: Location; spot: Spot }> {
  const location = await api.addLocation(name, as, over);
  return { location, spot: await api.addSpot(location.id, { name: spotName, ...over }, as) };
}

type Db = Api['db'];
/** Runs `action` once, just before the first call of a database method that `isWhen` picks. */
function justBefore<M extends 'getItem' | 'putItem' | 'queryItems' | 'transact'>(db: Db, method: M, isWhen: (...args: Parameters<Db[M]>) => boolean, action: () => Promise<unknown>): void {
  const original = db[method].bind(db) as (...args: unknown[]) => Promise<unknown>;
  let isDone = false;
  const replacement = async (...args: unknown[]): Promise<unknown> => {
    if (!isDone && isWhen(...(args as Parameters<Db[M]>))) {
      isDone = true;
      await action();
    }
    return original(...args);
  };
  db[method] = replacement as Db[M];
}

/** Dean and Sam both logged a surf at Omaha. Sam also has Piha, and joined saying that the two Omahas are the same. */
async function twoInACrew() {
  const api = setup();
  const dean = await place(api, 'u1', 'Omaha', 'North end');
  const deans = await api.addRating(dean.spot.id, { note: 'Good' });
  const sam = await place(api, 'u2', 'Omaha Beach', 'The bar');
  const sams = await api.addRating(sam.spot.id, { note: 'Too big', size: 9 }, 'u2');
  const piha = await place(api, 'u2', 'Piha', 'Lion Rock', { lat: -36.95, lon: 174.46 });
  await api.start();
  const link = await api.invite();
  const joined = await api.join(link, 'u2', 'Sam', { locations: { [sam.location.id]: dean.location.id }, spots: { [sam.spot.id]: dean.spot.id } });
  expect(joined.status).toBe(201);
  return { ...api, dean, deans, sam, sams, piha, link };
}

describe('starting a crew', () => {
  it('keeps the places and ratings the person has', async () => {
    const api = setup();
    const { location, spot } = await place(api, 'u1', 'Omaha', 'North end');
    const rating = await api.addRating(spot.id);
    expect(await api.crewOf('u1')).toBeNull();
    expect(await api.start()).toMatchObject({ status: 201, body: { crew: { members: [{ name: 'Dean', isYou: true }] } } });
    expect(await api.places('u1')).toMatchObject([{ id: location.id, spots: [{ id: spot.id }] }]);
    expect(await api.log('u1')).toEqual({ ratings: [rating], crewRatings: [] });
  });

  it('is refused without a name, or in a second crew', async () => {
    const api = setup();
    expect(await api.start('u1', ' ')).toMatchObject({ status: 400, body: { field: 'name' } });
    await api.start();
    expect(await api.start()).toMatchObject({ status: 409, body: { error: 'already_in_crew' } });
  });

  it('happens once when asked for twice at the same time', async () => {
    const api = setup();
    await place(api, 'u1', 'Omaha', 'North end');
    const replies = await Promise.all([api.start(), api.start()]);
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await api.names('u1')).toEqual([['Omaha', ['North end']]]);
    // One crew, with its one location and spot.
    expect([...api.db.items.values()].filter((i) => i.pk.startsWith('CREWREC#'))).toHaveLength(1);
    expect([...api.db.items.values()].filter((i) => i.pk.startsWith('CREW#'))).toHaveLength(2);
  });
});

describe('invites', () => {
  it('say who is in the crew and which places are near', async () => {
    const api = setup();
    const dean = await place(api, 'u1', 'Omaha', 'North end');
    await place(api, 'u1', 'Raglan', 'Manu Bay', { lat: -37.82, lon: 174.81 });
    const sam = await place(api, 'u2', 'Omaha Beach', 'The bar', { lat: -36.35 });
    await place(api, 'u2', 'Piha', 'Lion Rock', { lat: -36.95, lon: 174.46 });
    await api.start();
    const details = (await api.call('GET', `/crew/invites/${await api.invite()}`, { as: 'u2' })).body as InviteDetails;
    expect(details.members).toEqual(['Dean']);
    expect(details.nearby).toHaveLength(1);
    expect(details.nearby).toMatchObject([{ mine: { id: sam.location.id, spots: [{ name: 'The bar' }] }, crew: [{ id: dean.location.id, spots: [{ id: dean.spot.id }] }] }]);
  });

  it('can be made by anyone in the crew, and only them', async () => {
    const api = await twoInACrew();
    expect(await api.call('POST', '/crew/invites', { as: 'u3' })).toEqual(NOT_FOUND);
    expect((await api.join(await api.invite('u2'), 'u3', 'Alex')).status).toBe(201);
    expect((await api.crewOf('u3'))?.members.map((m) => [m.name, m.isYou])).toEqual([
      ['Dean', false],
      ['Sam', false],
      ['Alex', true],
    ]);
  });

  it('stop working after 7 days, and never work when made up', async () => {
    const api = setup();
    await api.start();
    const link = await api.invite();
    for (const wrong of ['x', `${link}0`, link.slice(0, 37), `${link.slice(0, -1)}g`, '']) expect(await api.join(wrong)).toEqual(NOT_FOUND);
    expect(await api.call('POST', '/crew/join', { as: 'u2', body: { name: 'Sam', invite: 5 } })).toEqual(NOT_FOUND);
    api.clock.now = new Date(api.clock.now.getTime() + 7 * DAY_MS);
    expect(await api.call('GET', `/crew/invites/${link}`, { as: 'u2' })).toEqual(NOT_FOUND);
    expect(await api.join(link)).toEqual(NOT_FOUND);
  });

  it('are refused when there are too many, so that none stops working early', async () => {
    const api = setup();
    await api.start();
    const first = await api.invite();
    for (let i = 1; i < MAX_INVITES; i++) await api.invite();
    expect(await api.call('POST', '/crew/invites')).toEqual({ status: 409, body: { error: 'too_many_invites' } });
    expect((await api.join(first)).status).toBe(201);
  });

  it('are refused for a name that is taken, a person in a crew, and a full crew', async () => {
    const api = setup();
    await api.start();
    const link = await api.invite();
    expect(await api.join(link, 'u2', ' dean')).toMatchObject({ status: 400, body: { field: 'name', message: expect.stringContaining('already has that name') as string } });
    for (let i = 2; i <= MAX_MEMBERS; i++) expect((await api.join(link, `u${i}`, `Person ${i}`)).status).toBe(201);
    expect(await api.join(link, 'late', 'Late')).toMatchObject({ status: 409, body: { error: 'crew_full' } });
    expect(await api.join(link, 'u2', 'Again')).toMatchObject({ status: 409, body: { error: 'already_in_crew' } });
  });
});

describe('joining', () => {
  /** Dean's crew has Omaha. Sam's own Omaha is the same, and Sam also has Piha. */
  async function aboutToJoin() {
    const api = setup();
    const dean = await place(api, 'u1', 'Omaha', 'North end');
    const sam = await place(api, 'u2', 'Omaha Beach', 'The bar');
    const sams = await api.addRating(sam.spot.id, {}, 'u2');
    await place(api, 'u2', 'Piha', 'Lion Rock');
    await api.start();
    const link = await api.invite();
    const matches = { locations: { [sam.location.id]: dean.location.id }, spots: { [sam.spot.id]: dean.spot.id } };
    return { ...api, dean, sams, link, joinAsSame: () => api.join(link, 'u2', 'Sam', matches) };
  }

  it('shows the crew nothing of someone who did not get in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = await aboutToJoin();
    vi.spyOn(api.db, 'transact').mockRejectedValueOnce(new Error('db'));
    expect((await api.joinAsSame()).status).toBe(500);
    expect(await api.names('u1')).toEqual([['Omaha', ['North end']]]);

    // Two people choose the same name at the same moment.
    await place(api, 'u3', 'Secret', 'Reef');
    const replies = await Promise.all([api.joinAsSame(), api.join(api.link, 'u3', 'Sam')]);
    expect(replies.map((r) => r.status)).toEqual([201, 400]);
    expect((await api.names('u1')).map(([name]) => name)).toEqual(['Omaha', 'Piha']);
  });

  it.each(['LOC#', 'RATING#'])('is finished by whoever asks next when it stopped at %s, so a place in use is safe', async (stopAt) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = await aboutToJoin();
    const putItem = api.db.putItem.bind(api.db);
    const put = vi.spyOn(api.db, 'putItem').mockImplementation((item, ...rest) => (item.sk.startsWith(stopAt) ? Promise.reject(new Error('db')) : putItem(item, ...rest)));
    expect((await api.joinAsSame()).status).toBe(500);
    put.mockRestore();
    expect(await api.call('DELETE', `/spots/${api.dean.spot.id}?confirm=true`)).toEqual({ status: 409, body: { error: 'in_use' } });
    expect((await api.names('u1')).map(([name]) => name)).toEqual(['Omaha', 'Piha']);
    expect((await api.log('u1')).crewRatings).toMatchObject([{ id: api.sams.id, spotId: api.dean.spot.id }]);
  });

  it('is finished by two requests at once without undoing a change made between them', async () => {
    const api = await aboutToJoin();
    // One request is about to move Sam's rating, when another moves it and changes it.
    let isEdited = false;
    justBefore(
      api.db,
      'putItem',
      (item) => item.sk.startsWith('RATING#'),
      async () => {
        isEdited = true;
        expect((await api.call('PATCH', `/ratings/${api.sams.id}`, { as: 'u2', body: { size: 1 } })).status).toBe(200);
      },
    );
    expect((await api.joinAsSame()).status).toBe(201);
    expect(isEdited).toBe(true);
    expect((await api.log('u2')).ratings).toMatchObject([{ size: 1, spotId: api.dean.spot.id }]);
  });

  it('merges the places that are the same, adds the rest, and moves the ratings', async () => {
    const api = await twoInACrew();
    const both = [
      ['Omaha', ['North end']],
      ['Piha', ['Lion Rock']],
    ];
    for (const as of ['u1', 'u2']) expect(await api.names(as)).toEqual(both);
    const moved = { id: api.sams.id, spotId: api.dean.spot.id, locationId: api.dean.location.id };
    expect((await api.log('u2')).ratings).toMatchObject([moved]);
    expect((await api.log('u1')).crewRatings).toMatchObject([{ ...moved, note: 'Too big', by: { name: 'Sam' } }]);
  });

  it("keeps a moved rating's whole day", async () => {
    const api = await twoInACrew();
    const calls = api.fetchImpl.mock.calls.length;
    api.clock.now = YEARS_LATER; // Nothing is left in the cache.
    for (const as of ['u1', 'u2']) expect(((await api.call('GET', `/ratings/${api.sams.id}/day`, { as })).body as ForecastDay).hours).toHaveLength(24);
    expect(api.fetchImpl).toHaveBeenCalledTimes(calls);
  });

  it('adds a new spot to a location that is the same, and ignores a match that makes no sense', async () => {
    const api = setup();
    const dean = await place(api, 'u1', 'Omaha', 'North end');
    const other = await place(api, 'u1', 'Piha', 'Lion Rock');
    const sam = await place(api, 'u2', 'Omaha Beach', 'The bar');
    await api.addRating(sam.spot.id, {}, 'u2');
    await api.start();
    // Lion Rock is not at Omaha, so The bar stays a spot of its own.
    await api.join(await api.invite(), 'u2', 'Sam', { locations: { [sam.location.id]: dean.location.id, x: 'y' }, spots: { [sam.spot.id]: other.spot.id } });
    expect(await api.names('u1')).toEqual([
      ['Omaha', ['North end', 'The bar']],
      ['Piha', ['Lion Rock']],
    ]);
    expect((await api.log('u2')).ratings).toMatchObject([{ spotId: sam.spot.id, locationId: dean.location.id }]);
  });

  it('works for several people at the same moment', async () => {
    const api = setup();
    await api.start();
    const link = await api.invite();
    const replies = await Promise.all([api.join(link, 'u2', 'Sam'), api.join(link, 'u3', 'Alex')]);
    expect(replies.map((r) => r.status)).toEqual([201, 201]);
    expect((await api.crewOf('u1'))?.members).toHaveLength(3);
  });

  it('happens once when asked for twice at the same time, and loses no places', async () => {
    const api = setup();
    await place(api, 'u2', 'Piha', 'Lion Rock');
    await api.start();
    const link = await api.invite();
    const replies = await Promise.all([api.join(link), api.join(link)]);
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await api.names('u2')).toEqual([['Piha', ['Lion Rock']]]);
    await api.remove('Sam', 'u2');
    expect(await api.names('u2')).toEqual([['Piha', ['Lion Rock']]]);
  });

  it('leaves the person as they were when it fails, and can be tried again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = setup();
    const { spot } = await place(api, 'u2', 'Piha', 'Lion Rock');
    const rating = await api.addRating(spot.id, {}, 'u2');
    await api.start();
    const link = await api.invite();
    vi.spyOn(api.db, 'transact').mockRejectedValueOnce(new Error('db'));
    expect((await api.join(link)).status).toBe(500);
    expect(await api.crewOf('u2')).toBeNull();
    expect(await api.log('u2')).toEqual({ ratings: [rating], crewRatings: [] });
    expect((await api.log('u1')).crewRatings).toEqual([]);
    expect((await api.join(link)).status).toBe(201);
    expect(await api.names('u1')).toEqual([['Piha', ['Lion Rock']]]);
  });

  it('finishes moving the ratings on the next request when it stopped part way', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = setup();
    const dean = await place(api, 'u1', 'Omaha', 'North end');
    const sam = await place(api, 'u2', 'Omaha Beach', 'The bar');
    const { id } = await api.addRating(sam.spot.id, {}, 'u2');
    await api.start();
    const link = await api.invite();
    const putItem = api.db.putItem.bind(api.db);
    const put = vi.spyOn(api.db, 'putItem').mockImplementation((item, ...rest) => (item.sk.startsWith('RATING#') ? Promise.reject(new Error('db')) : putItem(item, ...rest)));
    const matches = { locations: { [sam.location.id]: dean.location.id }, spots: { [sam.spot.id]: dean.spot.id } };
    expect((await api.join(link, 'u2', 'Sam', matches)).status).toBe(500);
    put.mockRestore();
    const calls = api.fetchImpl.mock.calls.length;
    api.clock.now = YEARS_LATER;
    expect((await api.log('u2')).ratings).toMatchObject([{ id, spotId: dean.spot.id, locationId: dean.location.id }]);
    expect(((await api.call('GET', `/ratings/${id}/day`, { as: 'u2' })).body as ForecastDay).hours).toHaveLength(24);
    expect(api.fetchImpl).toHaveBeenCalledTimes(calls);
  });
});

describe('sharing', () => {
  it("shows each person's ratings apart, and scores from their own only", async () => {
    const api = await twoInACrew();
    const path = `/locations/${api.dean.location.id}/forecast?from=2026-12-27`;
    const [spot] = ((await api.call('GET', path)).body as LocationForecast).spots;
    expect(spot?.ratings.map((r) => r.id)).toEqual([api.deans.id]);
    expect(spot?.crewRatings).toMatchObject([{ id: api.sams.id, by: { name: 'Sam' } }]);

    // Sam rated conditions like those on this date. That scores the spot for Sam and not for Dean.
    const corrections = { swellHeightM: 0.6, swellDirectionDeg: 80, swellPeriodS: 5, windDirectionDeg: 50, tideStage: 'high' };
    await api.call('PATCH', `/ratings/${api.sams.id}`, { as: 'u2', body: { corrections, worthTrip: 4 } });
    const source = async (as: string) =>
      ((await api.call('GET', '/best?date=2026-12-27', { as })).body as BestPlaces).entries.find((e) => e.spotName === 'North end')?.source;
    expect(await source('u2')).toBe('ratings');
    expect(await source('u1')).toBe('forecast');
  });

  it('lets anyone add, change and rate places', async () => {
    const api = await twoInACrew();
    expect((await api.call('PATCH', `/spots/${api.dean.spot.id}`, { as: 'u2', body: { name: 'Northern end' } })).status).toBe(200);
    await api.addSpot(api.piha.location.id, { name: 'South' });
    expect(await api.names('u2')).toEqual([
      ['Omaha', ['Northern end']],
      ['Piha', ['Lion Rock', 'South']],
    ]);
    await api.addRating(api.piha.spot.id);
    expect((await api.log('u2')).crewRatings).toHaveLength(2);
  });

  it("never lets anyone change or delete another's rating", async () => {
    const api = await twoInACrew();
    expect(await api.call('PATCH', `/ratings/${api.sams.id}`, { body: { size: 1 } })).toEqual(NOT_FOUND);
    expect(await api.call('DELETE', `/ratings/${api.sams.id}`)).toEqual(NOT_FOUND);
    expect((await api.log('u2')).ratings).toMatchObject([{ size: 9 }]);
  });

  it('keeps a place while someone else has ratings there', async () => {
    const api = await twoInACrew();
    const refused = { status: 409, body: { error: 'in_use' } };
    expect(await api.call('DELETE', `/spots/${api.dean.spot.id}?confirm=true`)).toEqual(refused);
    expect(await api.call('DELETE', `/locations/${api.dean.location.id}?confirm=true`, { as: 'u2' })).toEqual(refused);
    expect((await api.log('u1')).ratings).toHaveLength(1);
    expect((await api.call('DELETE', `/locations/${api.piha.location.id}`)).status).toBe(204);
  });

  it('gives nothing to anyone outside the crew, and no login id to anyone inside', async () => {
    const api = await twoInACrew();
    const other = { as: 'u3' };
    expect(await api.places('u3')).toEqual([]);
    expect(await api.log('u3')).toEqual({ ratings: [], crewRatings: [] });
    const members = (await api.crewOf('u1'))!.members;
    const attempts = [
      await api.call('GET', `/ratings/${api.sams.id}/day`, other),
      await api.call('GET', `/locations/${api.dean.location.id}/forecast?from=2026-12-27`, other),
      await api.call('PATCH', `/spots/${api.dean.spot.id}`, { ...other, body: { name: 'Mine' } }),
      await api.call('DELETE', `/crew/members/${members[0]!.id}`, other),
      await api.call('POST', '/ratings', { ...other, body: { spotId: api.dean.spot.id, at: '2025-01-14T20:00:00Z', size: 5, breaking: 5, worthTrip: 3 } }),
    ];
    for (const attempt of attempts) expect(attempt).toEqual(NOT_FOUND);

    const seen = JSON.stringify([members, await api.log('u1'), await api.places('u1'), (await api.call('GET', `/crew/invites/${api.link}`, other)).body]);
    expect(seen).not.toMatch(/"u[12]"|"sub"|USER#|"pk"/);
  });
});

describe('leaving', () => {
  it('twice at once loses nothing', async () => {
    const api = setup();
    await place(api, 'u1', 'Omaha', 'North end');
    await api.start();
    const id = (await api.crewOf('u1'))!.members[0]!.id;
    const leave = () => api.call('DELETE', `/crew/members/${id}`);
    // The second request has read the crew, and the first then finishes before it reads the places.
    justBefore(api.db, 'queryItems', (pk) => pk.startsWith('CREW#'), async () => expect((await leave()).status).toBe(204));
    expect(await leave()).toEqual(NOT_FOUND);
    expect(await api.names('u1')).toEqual([['Omaha', ['North end']]]);
  });

  it('keeps a place added in another tab while joining', async () => {
    const api = setup();
    await api.start();
    const link = await api.invite();
    justBefore(api.db, 'transact', () => true, () => place(api, 'u2', 'Piha', 'Lion Rock'));
    expect((await api.join(link)).status).toBe(201);
    await api.remove('Sam', 'u2');
    expect(await api.names('u2')).toEqual([['Piha', ['Lion Rock']]]);
  });

  it('while a surf is being saved never leaves it without a place', async () => {
    const api = await twoInACrew();
    const { id: spotId } = await api.addSpot(api.dean.location.id, { name: 'South end' });
    const at = '2025-01-14T20:00:00Z';
    // Removed during the lookup, which is before the rating is there to say that Sam needs this spot.
    justBefore(api.db, 'getItem', (pk) => pk.startsWith('COND#'), () => api.remove('Sam', 'u1'));
    expect(await api.call('POST', '/ratings', { as: 'u2', body: { spotId, at, size: 5, breaking: 5, worthTrip: 3 } })).toEqual(NOT_FOUND);
    expect((await api.log('u2')).ratings).toHaveLength(1);
    justBefore(api.db, 'getItem', (pk) => pk.startsWith('COND#'), () => api.call('DELETE', `/spots/${spotId}`));
    expect(await api.call('POST', '/ratings', { body: { spotId, at, size: 5, breaking: 5, worthTrip: 3 } })).toEqual(NOT_FOUND);
  });

  it('takes the ratings out at once, and keeps them with the places for the person', async () => {
    const api = await twoInACrew();
    expect((await api.remove('Sam', 'u2')).status).toBe(204);
    expect((await api.log('u1')).crewRatings).toEqual([]);
    expect(await api.call('GET', `/ratings/${api.sams.id}/day`)).toEqual(NOT_FOUND);
    expect((await api.names('u1')).map(([name]) => name)).toEqual(['Omaha', 'Piha']);

    expect(await api.crewOf('u2')).toBeNull();
    const { ratings, crewRatings } = await api.log('u2');
    expect(crewRatings).toEqual([]);
    const kept = await api.places('u2');
    expect(kept.map((l) => l.name)).toEqual(['Omaha', 'Piha']);
    expect(kept[0]!.spots.map((s) => s.id)).toEqual([ratings[0]!.spotId]);
    expect(kept[1]).not.toHaveProperty('addedBy');
    // The two copies are now apart.
    await api.call('PATCH', `/locations/${kept[0]!.id}`, { as: 'u2', body: { name: 'Mine' } });
    expect((await api.names('u1'))[0]![0]).toBe('Omaha');
  });

  it('takes only places the person came with, added or rated', async () => {
    const api = setup();
    const omaha = await place(api, 'u1', 'Omaha', 'North end');
    const rated = await api.addSpot(omaha.location.id, { name: 'Rated' });
    await api.addSpot(omaha.location.id, { name: 'Not rated' });
    await place(api, 'u1', 'Raglan', 'Manu Bay');
    const sam = await place(api, 'u2', 'Never rated', 'Same as north end');
    await api.start();
    await api.join(await api.invite(), 'u2', 'Sam', { locations: { [sam.location.id]: omaha.location.id }, spots: { [sam.spot.id]: omaha.spot.id } });
    await api.addRating(rated.id, {}, 'u2');
    await place(api, 'u2', 'Added', 'Later');
    await api.remove('Sam', 'u2');
    expect(await api.names('u2')).toEqual([
      ['Omaha', ['North end', 'Rated']],
      ['Added', ['Later']],
    ]);
  });

  it('can be followed by joining again, with nothing doubled', async () => {
    const api = await twoInACrew();
    await api.remove('Sam', 'u2');
    // The crew has these already, so there is nothing to ask.
    expect((await api.call('GET', `/crew/invites/${api.link}`, { as: 'u2' })).body).toMatchObject({ nearby: [] });
    expect((await api.join(api.link)).status).toBe(201);
    expect(await api.names('u1')).toEqual([
      ['Omaha', ['North end']],
      ['Piha', ['Lion Rock']],
    ]);
    expect((await api.log('u1')).crewRatings).toMatchObject([{ id: api.sams.id, spotId: api.dean.spot.id }]);
  });

  it('is up to each person, and to the longest-standing one for others', async () => {
    const api = await twoInACrew();
    await api.join(api.link, 'u3', 'Alex');
    expect(await api.remove('Alex', 'u2')).toEqual({ status: 403, body: { error: 'not_allowed' } });
    expect(await api.remove('Nobody', 'u1')).toEqual(NOT_FOUND);
    expect((await api.remove('Dean', 'u1')).status).toBe(204);
    expect((await api.remove('Alex', 'u2')).status).toBe(204);
    expect((await api.crewOf('u2'))?.members.map((m) => m.name)).toEqual(['Sam']);
  });

  it('works for someone who is removed, and cancels the links they may still have', async () => {
    const api = await twoInACrew();
    expect((await api.remove('Sam', 'u1')).status).toBe(204);
    expect((await api.names('u2')).map(([name]) => name)).toEqual(['Omaha', 'Piha']);
    expect((await api.log('u2')).ratings).toHaveLength(1);
    expect(await api.join(api.link)).toEqual(NOT_FOUND);
    expect((await api.join(await api.invite())).status).toBe(201);
  });

  it('ends the crew with the last person, who keeps everything', async () => {
    const api = await twoInACrew();
    await api.remove('Sam', 'u2');
    await api.remove('Dean', 'u1');
    expect([...api.db.items.values()].filter((i) => /^(CREW|CREWREC|MEMBER)#/.test(i.pk))).toEqual([]);
    expect(await api.join(api.link, 'u3', 'Alex')).toEqual(NOT_FOUND);
    expect((await api.names('u1'))[0]).toEqual(['Omaha', ['North end']]);
    expect((await api.log('u1')).ratings.map((r) => r.id)).toEqual([api.deans.id]);
  });

  it('leaves the person in the crew when it fails, and can be tried again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = await twoInACrew();
    vi.spyOn(api.db, 'transact').mockRejectedValueOnce(new Error('db'));
    expect((await api.remove('Sam', 'u2')).status).toBe(500);
    expect((await api.log('u1')).crewRatings).toHaveLength(1);
    expect((await api.remove('Sam', 'u2')).status).toBe(204);
    expect((await api.names('u2')).map(([name]) => name)).toEqual(['Omaha', 'Piha']);
  });
});

describe('a membership that names someone else', () => {
  it.each(['Dean', 'Sam'])('gives nothing of the crew and changes nothing, naming %s', async (name) => {
    const api = await twoInACrew();
    const { crewId } = (await api.db.getItem('MEMBER#u1', 'CREW')) as unknown as { crewId: string };
    const memberId = (await api.crewOf('u1'))!.members.find((m) => m.name === name)!.id;
    // With a place still to be copied, which must not reach the crew.
    const planted: Location = { ...api.dean.location, id: 'planted', name: 'Planted' };
    await api.db.putItem({ pk: 'MEMBER#u3', sk: 'CREW', crewId, memberId, toDo: { added: { locations: [planted], spots: [] }, moves: {} } });
    const table = () => JSON.stringify([...api.db.items].sort(([a], [b]) => a.localeCompare(b)));
    const before = table();

    expect(await api.crewOf('u3')).toBeNull();
    expect(await api.places('u3')).toEqual([]);
    expect(await api.log('u3')).toEqual({ ratings: [], crewRatings: [] });
    expect(await api.call('GET', `/ratings/${api.deans.id}/day`, { as: 'u3' })).toEqual(NOT_FOUND);
    expect(await api.call('POST', '/crew/invites', { as: 'u3' })).toEqual(NOT_FOUND);
    expect(await api.call('DELETE', `/crew/members/${memberId}`, { as: 'u3' })).toEqual(NOT_FOUND);
    expect(table()).toBe(before);
  });
});
