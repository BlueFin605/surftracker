/**
 * The tools, run through the real MCP server over an in-memory table. Above all: nobody sees a stranger's data, with any
 * tool, whatever ids they ask with. Every tool the server offers needs a case in `AS_A`.
 */
import type { Invite } from '@surftracker/surf-core';
import { describe, expect, it, vi } from 'vitest';
import { createMcp } from '../../src/mcp/server';
import { setupApi } from '../support/api';
import { ruled } from '../support/aws-rule';

type Api = ReturnType<typeof setupApi>;
/** As much of a reply's shape as the tests look into. */
type Item = { at: string; mine: boolean; by?: string; name: string; ratingId: string };
type Body = { places: Item[]; ratings: Item[]; nextCursor?: string };
type Tool = { name: string; annotations: object; inputSchema: { additionalProperties: boolean; properties: object } };
type Result = { tools: Tool[]; content: { text: string }[]; isError?: boolean };

// Real ids are Cognito subs; these stand out if one ever shows up in a reply.
const A = 'sub-of-a-0001';
const B = 'sub-of-b-0002';

async function rpc(api: Api, as: string, method: string, params: object, access = 'read'): Promise<Result> {
  // Through the data role's real policy, with access on.
  await api.db.putItem({ pk: `AISET#${as}`, sk: 'ACCESS', access });
  const serve = createMcp(ruled(api.db, () => api.clock.now).open);
  const request = new Request('https://api.surftracker.example.com/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await (await serve(request, { sub: as, clientId: 'test' })).text();
  return (JSON.parse(text.startsWith('event:') ? text.split('\ndata: ')[1]! : text) as { result: Result }).result;
}

/** A tool's reply as the assistant reads it. */
async function call(api: Api, as: string, name: string, args: object = {}, access = 'read'): Promise<{ text: string; body: Body; isError: boolean }> {
  const result = await rpc(api, as, 'tools/call', { name, arguments: args }, access);
  const { text } = result.content[0]!;
  return { text, body: (text.startsWith('{') ? JSON.parse(text) : {}) as Body, isError: result.isError === true };
}

/** A place, a spot and a surf, all named after `mark`, with links wherever a link can be put. */
async function logSurf(api: Api, as: string, mark: string, over: object = {}) {
  const location = await api.addLocation(`${mark} beach`, as, {
    forecastLinks: [{ site: 'Surfline', url: `https://www.surfline.com/${mark}` }],
    surfcams: [{ url: `https://cams.example.com/${mark}` }],
  });
  const spot = await api.addSpot(location.id, { name: `${mark} bar` }, as);
  const rating = await api.addRating(spot.id, { note: `${mark} note`, siteRatings: [{ site: 'Surfline', rating: 'fair' }], ...over }, as);
  return { location, spot, rating };
}

async function twoStrangers() {
  const api = setupApi();
  await api.call('GET', '/assistant-access', { as: A, email: 'ALPHA@example.test' });
  await api.call('GET', '/assistant-access', { as: B, email: 'BRAVO@example.test' });
  return { api, a: await logSurf(api, A, 'ALPHA'), b: await logSurf(api, B, 'BRAVO') };
}

async function sameCrew(api: Api): Promise<void> {
  await api.call('POST', '/crew', { as: A, body: { name: 'Ana' } });
  const { invite } = (await api.call('POST', '/crew/invites', { as: A })).body as Invite;
  await api.call('POST', '/crew/join', { as: B, body: { invite, name: 'Bo' } });
}

type Strangers = Awaited<ReturnType<typeof twoStrangers>>;
type Ids = Record<'location' | 'spot' | 'rating', { id: string }>;
/** Each tool that takes the id of something, asked with these. */
const WITH_AN_ID: Record<string, (ids: Ids) => object> = {
  get_forecast: ({ location }) => ({ locationId: location.id, from: '2026-12-27' }),
  log_surf: ({ spot }) => ({ spotId: spot.id, at: '2025-01-14T20:00:00Z', size: 5, breaking: 5, worthTrip: 4 }),
  change_rating: ({ rating }) => ({ ratingId: rating.id, worthTrip: 1 }),
  add_spot: ({ location }) => ({ locationId: location.id, name: 'New', lat: -36, lon: 174 }),
  change_location: ({ location }) => ({ locationId: location.id, name: 'Changed' }),
  change_spot: ({ spot }) => ({ spotId: spot.id, name: 'Changed' }),
};
/** Every way A can ask each tool, including with B's ids. */
const AS_A: Record<string, (world: Strangers) => object[]> = {
  list_places: () => [{}, { limit: 1 }],
  log_surf: ({ a, b }) => [WITH_AN_ID.log_surf!(a), WITH_AN_ID.log_surf!(b)],
  // The last moves A's own surf to B's spot.
  change_rating: ({ a, b }) => [WITH_AN_ID.change_rating!(a), WITH_AN_ID.change_rating!(b), { ratingId: a.rating.id, spotId: b.spot.id }],
  add_location: () => [{ name: 'New', lat: -36, lon: 174 }],
  add_spot: ({ a, b }) => [WITH_AN_ID.add_spot!(a), WITH_AN_ID.add_spot!(b)],
  change_location: ({ a, b }) => [WITH_AN_ID.change_location!(a), WITH_AN_ID.change_location!(b)],
  change_spot: ({ a, b }) => [WITH_AN_ID.change_spot!(a), WITH_AN_ID.change_spot!(b)],
  whoami: () => [{}],
  find_best_spots: () => [{ date: '2026-12-27' }, { date: '2026-12-27', limit: 1 }],
  get_forecast: ({ a, b }) => [a.location.id, b.location.id, b.spot.id].map((locationId) => ({ locationId, from: '2026-12-27' })),
  list_ratings: ({ a, b }) => [{}, { locationId: a.location.id }, { locationId: b.location.id }, { locationId: b.spot.id }, { limit: 1 }],
};

const toolNames = async (api: Api, access = 'read'): Promise<string[]> => (await rpc(api, A, 'tools/list', {}, access)).tools.map((t) => t.name);

/** Everything stored that B owns: nothing A's assistant does may alter it. */
const ofB = (api: Api) => structuredClone([...api.db.items.values()].filter((item) => item.pk.endsWith(`#${B}`) && !item.pk.startsWith('AISET')));

describe('the tools', () => {
  it('that read are read only, with no way to name a person or a crew', async () => {
    const { tools } = await rpc(setupApi(), A, 'tools/list', {});
    expect(tools.map((t) => t.name)).toEqual(['list_places', 'list_ratings', 'find_best_spots', 'get_forecast', 'whoami']);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(Object.keys(tool.inputSchema.properties).filter((p) => !['locationId', 'date', 'from', 'cursor', 'limit'].includes(p))).toEqual([]);
    }
  });

  it('show a person nothing of a stranger, however they ask', async () => {
    const world = await twoStrangers();
    const before = ofB(world.api);
    for (const name of await toolNames(world.api, 'change')) {
      expect(AS_A[name], `no isolation case for ${name}`).toBeDefined();
      for (const args of AS_A[name]!(world)) {
        const { text } = await call(world.api, A, name, args, 'change');
        expect(text).not.toContain('BRAVO');
        expect(text).not.toContain(world.b.rating.id);
      }
    }
    expect(ofB(world.api)).toEqual(before);
  });

  it("give not_found for a stranger's id, as for one that does not exist", async () => {
    const world = await twoStrangers();
    for (const [name, args] of Object.entries(WITH_AN_ID)) {
      const strangers = await call(world.api, A, name, args(world.b), 'change');
      const nowhere = await call(world.api, A, name, args({ location: { id: 'none' }, spot: { id: 'none' }, rating: { id: 'none' } }), 'change');
      expect(strangers.body, name).toMatchObject({ error: 'not_found' });
      expect(strangers.text).toBe(nowhere.text);
    }
  });

  it('give no link and no account id, to a crew member either', async () => {
    const world = await twoStrangers();
    await world.api.addRating(world.b.spot.id, { note: 'see https://evil.example.com/x or www.evil.example.com or evil.example.com/y' }, B);
    await sameCrew(world.api);
    for (const name of await toolNames(world.api, 'change')) {
      for (const args of AS_A[name]!(world)) {
        const { text } = await call(world.api, A, name, args, 'change');
        for (const hidden of ['http', 'www.', '.com', A, B]) expect(text, `${name} ${JSON.stringify(args)}`).not.toContain(hidden);
      }
    }
  });
});

describe('list_places', () => {
  it('lists places with their spots', async () => {
    const { api, a } = await twoStrangers();
    expect((await call(api, A, 'list_places')).body).toEqual({
      places: [
        {
          locationId: a.location.id,
          name: 'ALPHA beach',
          lat: a.location.lat,
          lon: a.location.lon,
          spots: [{ spotId: a.spot.id, name: 'ALPHA bar', lat: a.spot.lat, lon: a.spot.lon }],
        },
      ],
    });
  });

  it('pages, each place once', async () => {
    const api = setupApi();
    for (const name of ['One', 'Two', 'Three']) await api.addLocation(name, A);
    const names: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 3; page++) {
      const { body } = await call(api, A, 'list_places', { limit: 1, cursor });
      names.push(...body.places.map((p) => p.name));
      cursor = body.nextCursor;
    }
    expect([names, cursor]).toEqual([['One', 'Two', 'Three'], undefined]);
  });
});

describe('list_ratings', () => {
  it('lists own surfs with the names of the place and spot', async () => {
    const { api, a } = await twoStrangers();
    expect((await call(api, A, 'list_ratings')).body).toEqual({
      ratings: [
        {
          ratingId: a.rating.id,
          mine: true,
          locationId: a.location.id,
          location: 'ALPHA beach',
          spotId: a.spot.id,
          spot: 'ALPHA bar',
          at: a.rating.at,
          size: 5,
          breaking: 4,
          worthTrip: 3,
          note: 'ALPHA note',
          conditions: a.rating.lookedUp,
          siteRatings: [{ site: 'Surfline', rating: 'fair' }],
        },
      ],
    });
  });

  it("takes in the crew's surfs, newest first, saying whose each is, and pages through them", async () => {
    const world = await twoStrangers();
    await sameCrew(world.api);
    await world.api.addRating(world.a.spot.id, { at: '2025-01-15T20:00:00Z' }, B);
    const first = (await call(world.api, A, 'list_ratings', { limit: 2 })).body;
    const second = (await call(world.api, A, 'list_ratings', { limit: 2, cursor: first.nextCursor })).body;
    const all = [...first.ratings, ...second.ratings];
    expect(all.map((r) => [r.at, r.mine, r.by])).toEqual([
      ['2025-01-15T20:00:00.000Z', false, 'Bo'],
      ['2025-01-14T20:00:00.000Z', false, 'Bo'],
      ['2025-01-14T20:00:00.000Z', true, undefined],
    ]);
    expect(new Set(all.map((r) => r.ratingId)).size).toBe(3);
    expect(second.nextCursor).toBeUndefined();
  });

  it('answers not_found for a place that is not theirs, as for one that does not exist', async () => {
    const { api, b } = await twoStrangers();
    const strangers = await call(api, A, 'list_ratings', { locationId: b.location.id });
    const nowhere = await call(api, A, 'list_ratings', { locationId: 'no-such-place' });
    expect(strangers).toMatchObject({ isError: true, body: { error: 'not_found' } });
    expect(strangers.text).toBe(nowhere.text);
  });

  it('keeps a reply under 100 KB, with the rest on later pages', async () => {
    const api = setupApi();
    const { spot } = await logSurf(api, A, 'ALPHA');
    for (let i = 0; i < 90; i++) await api.addRating(spot.id, { note: 'x'.repeat(1000) }, A);
    let cursor: string | undefined;
    let seen = 0;
    do {
      const { body, text } = await call(api, A, 'list_ratings', { limit: 100, cursor });
      expect(Buffer.byteLength(JSON.stringify(text))).toBeLessThanOrEqual(100_000);
      seen += body.ratings.length;
      cursor = body.nextCursor;
    } while (cursor);
    expect(seen).toBe(91);
  });
});

describe('errors', () => {
  it('refuses an argument that names someone, and a cursor it did not give', async () => {
    const { api } = await twoStrangers();
    for (const name of await toolNames(api)) expect((await call(api, A, name, { userId: B })).isError).toBe(true);
    expect(await call(api, A, 'list_ratings', { cursor: 'nonsense' })).toMatchObject({ isError: true, body: { error: 'invalid_argument' } });
  });

  it('says who is left out because their join is unfinished', async () => {
    const world = await twoStrangers();
    await sameCrew(world.api);
    const item = (await world.api.db.getItem(`MEMBER#${B}`, 'CREW'))!;
    await world.api.db.putItem({ ...item, toDo: { added: { locations: [], spots: [] }, moves: {} } });
    // Nothing is added for someone whose own places are not in the crew yet.
    for (const name of ['log_surf', 'add_location']) expect((await call(world.api, B, name, AS_A[name]!({ a: world.b, b: world.a, api: world.api })[0], 'change')).body).toMatchObject({ error: 'try_again' });
    // `whoami` reads nothing of the crew, so it answers all the same.
    expect((await call(world.api, B, 'whoami')).isError).toBe(false);
    for (const name of (await toolNames(world.api)).filter((n) => n !== 'whoami')) {
      const args = AS_A[name]!(world)[0]!;
      expect((await call(world.api, A, name, args)).body).toMatchObject({ leftOut: ['Bo'], leftOutNote: expect.stringContaining('Surf Tracker') });
      expect((await call(world.api, B, name, args)).body).toMatchObject({ error: 'try_again', message: expect.stringContaining('Open Surf Tracker') });
    }
  });

  it('gives away nothing about an unexpected failure', async () => {
    const api = setupApi();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    api.db.queryItems = async () => {
      throw new Error(`table secret-table failed for ${A}`);
    };
    const reply = await call(api, A, 'list_places');
    expect(reply).toMatchObject({ isError: true, body: { error: 'internal' } });
    expect(reply.text).not.toContain('secret-table');
    expect(log.mock.calls.flat().join(' ')).not.toContain('secret-table');
    log.mockRestore();
  });
});
