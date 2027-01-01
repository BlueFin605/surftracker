/** The tools that change something: they save what the web app would, and only what the person may change. */
import type { Invite, Location, LocationWithSpots, Rating, Spot, SurfLog } from '@surftracker/surf-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMcp } from '../../src/mcp/server';
import { setupApi } from '../support/api';
import { ruled } from '../support/aws-rule';
import { callTool, type Api } from '../support/mcp';

const LINKS = { forecastLinks: [{ site: 'Surfline', url: 'https://www.surfline.com/x' }], surfcams: [{ url: 'https://cams.example.com/x' }] };
const SURF = { at: '2025-01-15T09:00:00+13:00', size: 5, breaking: 4, worthTrip: 3, note: 'Clean' };
type Reply = { saved: Record<string, unknown>; error?: string; message?: string };

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());

/** Every call goes through the data role's real policy, and nothing it does may be refused there. */
async function change(api: Api, name: string, args: object, as = 'u1') {
  api.clock.now = new Date(api.clock.now.getTime() + 1); // Real records are never created at the same instant.
  const reply = await callTool<Reply>(api, name, args, { as, access: 'change' });
  expect(reply.denied).toEqual([]);
  return reply.body;
}
const places = async (api: Api, as = 'u1') => ((await api.call('GET', '/locations', { as })).body as { locations: LocationWithSpots[] }).locations;
const log = async (api: Api, as = 'u1') => (await api.call('GET', '/ratings', { as })).body as SurfLog;

async function inACrew(api: Api): Promise<void> {
  await api.call('POST', '/crew', { as: 'u1', body: { name: 'Ana' } });
  const { invite } = (await api.call('POST', '/crew/invites', { as: 'u1' })).body as Invite;
  await api.call('POST', '/crew/join', { as: 'u2', body: { invite, name: 'Bo' } });
  await api.call('GET', '/locations', { as: 'u2' });
}

describe('what they say about themselves', () => {
  it('a tool that overwrites says so, and none deletes', async () => {
    const api = setupApi();
    await api.db.putItem({ pk: 'AISET#u1', sk: 'ACCESS', access: 'change' });
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    const text = await (await createMcp(ruled(api.db).open)(new Request('https://x.example.com/mcp', { method: 'POST', headers, body }), { sub: 'u1', clientId: 't' })).text();
    const { tools } = (JSON.parse(text.startsWith('event:') ? text.split('\ndata: ')[1]! : text) as { result: { tools: { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[] } }).result;
    const writing = tools.filter((t) => !t.annotations.readOnlyHint);
    expect(writing.map((t) => [t.name, t.annotations.destructiveHint])).toEqual([
      ['log_surf', false],
      ['change_rating', true],
      ['add_location', false],
      ['add_spot', false],
      ['change_location', true],
      ['change_spot', true],
    ]);
  });
});

describe('log_surf', () => {
  it('saves what the web app would, with the conditions and the day looked up', async () => {
    const api = setupApi();
    const spot = await api.addSpot((await api.addLocation()).id);
    const web = await api.addRating(spot.id, SURF);
    const { saved } = await change(api, 'log_surf', { spotId: spot.id, ...SURF, corrections: { swellHeightM: 2 } });
    expect(saved).toMatchObject({ mine: true, location: 'Omaha', spot: 'North end', at: '2025-01-14T20:00:00.000Z', note: 'Clean', conditions: { swellHeightM: 2 } });
    const { ratings } = await log(api);
    const own = ratings.find((r) => r.id === saved['ratingId'])!;
    expect(own).toEqual({ ...web, id: own.id, corrections: { swellHeightM: 2 }, createdAt: own.createdAt, updatedAt: own.updatedAt });
    expect(await api.db.getItem('USER#u1', `RATINGDAY#${own.id}`)).toBeDefined();
  });

  it.each([['off', 'access_off'], ['read', 'read_only']])('saves nothing once access goes to %s while the conditions are being looked up', async (access, error) => {
    const api = setupApi();
    const spot = await api.addSpot((await api.addLocation()).id);
    const { fetchImpl } = api;
    const fetchAfter = (async (...args: Parameters<typeof fetch>) => {
      await api.db.putItem({ pk: 'AISET#u1', sk: 'ACCESS', access });
      return fetchImpl(...args);
    }) as typeof fetch;
    expect(await change({ ...api, fetchImpl: fetchAfter } as Api, 'log_surf', { spotId: spot.id, ...SURF })).toMatchObject({ error });
    expect((await log(api)).ratings).toEqual([]);
  });

  it('says what is wrong, and saves nothing', async () => {
    const api = setupApi();
    const spot = await api.addSpot((await api.addLocation()).id);
    expect(await change(api, 'log_surf', { spotId: spot.id, ...SURF, at: '2030-01-01T00:00:00Z' })).toEqual({ error: 'invalid_argument', message: 'The time cannot be in the future.' });
    expect(await change(api, 'log_surf', { spotId: spot.id, ...SURF, size: 10 })).toMatchObject({ error: 'invalid_argument' });
    expect((await log(api)).ratings).toEqual([]);
  });

  it('saves the surf when the conditions cannot be looked up', async () => {
    const api = setupApi();
    const spot = await api.addSpot((await api.addLocation()).id);
    api.fetchImpl.mockRejectedValue(new Error('down'));
    expect((await change(api, 'log_surf', { spotId: spot.id, ...SURF })).saved).toMatchObject({ conditions: {} });
    expect((await log(api)).ratings).toHaveLength(1);
  });
});

describe('change_rating', () => {
  async function withOne() {
    const api = setupApi();
    const spot = await api.addSpot((await api.addLocation()).id);
    return { api, spot, rating: await api.addRating(spot.id, { ...SURF, corrections: { swellHeightM: 2 }, siteRatings: [{ site: 'Surfline', rating: 'fair' }] }) };
  }

  it('changes what is given, clears what is null, and leaves the rest', async () => {
    const { api, rating } = await withOne();
    await change(api, 'change_rating', { ratingId: rating.id, worthTrip: 5, note: null });
    const [now] = (await log(api)).ratings;
    expect(now).toEqual({ ...rating, note: undefined, worthTrip: 5, updatedAt: now!.updatedAt });
  });

  it('refuses nothing to change, and text in which a link was hidden', async () => {
    const { api, rating } = await withOne();
    expect(await change(api, 'change_rating', { ratingId: rating.id })).toMatchObject({ error: 'invalid_argument', message: 'Say what to change.' });
    expect(await change(api, 'change_rating', { ratingId: rating.id, note: 'see [link removed]' })).toMatchObject({ error: 'invalid_argument' });
    expect((await log(api)).ratings).toEqual([rating]);
  });

  it("gives not_found for a crewmate's surf, and changes nothing", async () => {
    const { api, spot } = await withOne();
    await inACrew(api);
    const theirs = await api.addRating(spot.id, {}, 'u2');
    expect(await change(api, 'change_rating', { ratingId: theirs.id, worthTrip: 1 })).toMatchObject({ error: 'not_found' });
    expect((await log(api, 'u2')).ratings).toEqual([theirs] satisfies Rating[]);
  });
});

describe('the place tools', () => {
  it('add a place with its first spot, and another spot', async () => {
    const api = setupApi();
    const added = (await change(api, 'add_location', { name: 'Piha', lat: -36.95, lon: 174.46, facingDeg: 250 })).saved as { locationId: string };
    await change(api, 'add_spot', { locationId: added.locationId, name: 'South', lat: -36.96, lon: 174.46 });
    const [piha] = await places(api);
    expect(piha).toMatchObject({ id: added.locationId, name: 'Piha', spots: [{ name: 'Piha', facingDeg: 250 }, { name: 'South' }] });
  });

  it('change a place and a spot, and keep the links and surfcams', async () => {
    const api = setupApi();
    const location = await api.addLocation('Omaha', 'u1', LINKS);
    const spot = await api.addSpot(location.id, { facingDeg: 90 });
    const reply = await change(api, 'change_location', { locationId: location.id, name: 'Omaha Beach' });
    expect(JSON.stringify(reply)).not.toContain('http');
    await change(api, 'change_spot', { spotId: spot.id, lat: -36.3, facingDeg: null });
    const [now] = await places(api);
    expect(now).toMatchObject({ name: 'Omaha Beach', lat: location.lat, ...LINKS } satisfies Partial<Location>);
    expect(now!.spots[0]).toMatchObject({ name: 'North end', lat: -36.3 } satisfies Partial<Spot>);
    expect(now!.spots[0]).not.toHaveProperty('facingDeg');
  });

  it('do not take a link', async () => {
    const api = setupApi();
    const location = await api.addLocation();
    expect(await change(api, 'change_location', { locationId: location.id, ...LINKS })).toMatchObject({ error: 'invalid_argument', message: 'Not usable: forecastLinks, surfcams.' });
  });

  it("in a crew add to and change the crew's places", async () => {
    const api = setupApi();
    const location = await api.addLocation();
    await inACrew(api);
    await change(api, 'add_location', { name: 'Piha', lat: -36.95, lon: 174.46 }, 'u2');
    await change(api, 'change_location', { locationId: location.id, name: 'Omaha Beach' }, 'u2');
    const seen = await places(api, 'u1');
    expect(seen.map((l) => l.name)).toEqual(['Omaha Beach', 'Piha']);
    expect(seen[1]!.addedBy).toBeDefined();
  });

  it('add at most 10 places and spots a day, not counting what was refused', async () => {
    const api = setupApi();
    const { id } = await api.addLocation();
    for (let i = 0; i < 9; i++) expect(await change(api, 'add_spot', { locationId: id, name: `${i}`, lat: -36, lon: 174 })).toHaveProperty('saved');
    expect(await change(api, 'add_spot', { locationId: 'none', name: 'x', lat: -36, lon: 174 })).toMatchObject({ error: 'not_found' });
    expect(await change(api, 'add_location', { name: ' ', lat: -36, lon: 174 })).toMatchObject({ error: 'invalid_argument' });
    expect(await change(api, 'add_location', { name: 'Tenth', lat: -36, lon: 174 })).toHaveProperty('saved');
    for (const [name, args] of [['add_location', {}], ['add_spot', { locationId: id }]] as const) {
      expect(await change(api, name, { ...args, name: 'Eleventh', lat: -36, lon: 174 })).toMatchObject({ error: 'limit_reached' });
    }
    expect(JSON.stringify(await places(api))).not.toContain('Eleventh');
    api.clock.now = new Date(api.clock.now.getTime() + 86_400_000);
    expect(await change(api, 'add_location', { name: 'Next day', lat: -36, lon: 174 })).toHaveProperty('saved');
  });
});
