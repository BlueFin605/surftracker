/** The one-off move of crew and membership records to their own keys, run on records in the old shape. */
import type { Crew, Invite, LocationWithSpots } from '@surftracker/surf-core';
import { describe, expect, it, vi } from 'vitest';
import type { Item } from '../src/db';
import { moveCrewRecords } from '../src/move-crew-records';
import { setupApi } from './support/api';

type Api = ReturnType<typeof setupApi>;

const table = (api: Api): string => JSON.stringify([...api.db.items].sort(([a], [b]) => a.localeCompare(b)));
/** What the script's scan finds. */
const crewItems = (api: Api): Item[] => [...api.db.items.values()].filter((i) => i.sk === 'CREW').map((i) => structuredClone(i));
const keys = (api: Api): string[] => crewItems(api).map((i) => i.pk.split('#')[0]!).sort();
const move = (api: Api, apply: boolean) => moveCrewRecords(api.db, crewItems(api), { apply });

/** Puts every crew and membership record back where it was before the move. */
async function makeOld(api: Api): Promise<void> {
  for (const item of crewItems(api)) {
    await api.db.deleteItem(item.pk, item.sk);
    await api.db.putItem({ ...item, pk: item.pk.replace(/^MEMBER#/, 'USER#').replace(/^CREWREC#/, 'CREW#') });
  }
}

const join = (api: Api, as: string, invite: string, name: string) => api.call('POST', '/crew/join', { as, body: { invite, name } });
const crewOf = async (api: Api, as: string) => ((await api.call('GET', '/crew', { as })).body as { crew: Crew | null }).crew;
const placeNames = async (api: Api, as: string) => ((await api.call('GET', '/locations', { as })).body as { locations: LocationWithSpots[] }).locations.map((l) => l.name);

/** Dean has a crew and an invite. Sam's join stopped part way, so their place is still to be copied. All in the old shape. */
async function oldCrew() {
  const api = setupApi();
  await api.addLocation('Omaha', 'u1');
  await api.addLocation('Piha', 'u2');
  await api.call('POST', '/crew', { as: 'u1', body: { name: 'Dean' } });
  const { invite } = (await api.call('POST', '/crew/invites', { as: 'u1' })).body as Invite;

  const putItem = api.db.putItem;
  api.db.putItem = async (item, onlyIf) => {
    if (item.sk.startsWith('LOC#')) throw new Error('stopped');
    return putItem(item, onlyIf);
  };
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect((await join(api, 'u2', invite, 'Sam')).status).toBe(500);
  log.mockRestore();
  api.db.putItem = putItem;

  await makeOld(api);
  return { api, invite };
}

describe('moving crew records to their own keys', () => {
  it('finds nobody in a crew until the old records are moved', async () => {
    const { api } = await oldCrew();
    expect(await crewOf(api, 'u1')).toBeNull();
  });

  it('lists what would move in a dry run, memberships first, and writes nothing', async () => {
    const { api } = await oldCrew();
    const before = table(api);
    const { moved, skipped } = await move(api, false);
    expect(moved.map(({ from, to }) => [from.split('#')[0], to.split('#')[0]])).toEqual([
      ['USER', 'MEMBER'],
      ['USER', 'MEMBER'],
      ['CREW', 'CREWREC'],
    ]);
    expect(moved.every(({ from, to }) => from.split('#')[1] === to.split('#')[1])).toBe(true);
    expect(skipped).toEqual([]);
    expect(table(api)).toBe(before);
  });

  it('keeps the crew, its invite and a half-done join, and can be run twice', async () => {
    const { api, invite } = await oldCrew();
    expect((await move(api, true)).moved).toHaveLength(3);
    expect(keys(api)).toEqual(['CREWREC', 'MEMBER', 'MEMBER']);
    const after = table(api);
    expect(await move(api, true)).toEqual({ moved: [], skipped: [] });
    expect(table(api)).toBe(after);

    expect((await crewOf(api, 'u1'))?.members.map((m) => m.name)).toEqual(['Dean', 'Sam']);
    expect(await placeNames(api, 'u1')).toEqual(['Omaha', 'Piha']);
    expect((await join(api, 'u3', invite, 'Alex')).status).toBe(201);
    expect(await placeNames(api, 'u3')).toEqual(['Omaha', 'Piha']);
  });

  it('leaves an old record in place, and says so, when there is already one at the new key', async () => {
    const { api } = await oldCrew();
    // Between the release and the move, Dean started another crew.
    expect((await api.call('POST', '/crew', { as: 'u1', body: { name: 'Dean' } })).status).toBe(201);
    const { skipped } = await move(api, true);
    expect(skipped).toEqual([{ from: 'USER#u1', to: 'MEMBER#u1', why: expect.stringContaining('already') }]);
    expect(await api.db.getItem('USER#u1', 'CREW')).toBeDefined();
  });

  it('does not move a record that changed after it was found, so a second run can', async () => {
    const { api } = await oldCrew();
    const found = crewItems(api);
    const crew = found.find((i) => i.pk.startsWith('CREW#'))!;
    await api.db.putItem({ ...crew, version: (crew.version as number) + 1 });
    const getItem = api.db.getItem;
    // The script reads the record just before the change lands.
    api.db.getItem = async (pk, sk) => (pk === crew.pk ? structuredClone(crew) : getItem(pk, sk));
    expect((await moveCrewRecords(api.db, found, { apply: true })).skipped).toMatchObject([{ from: crew.pk, why: expect.stringContaining('again') }]);
    api.db.getItem = getItem;
    expect((await move(api, true)).moved).toMatchObject([{ from: crew.pk }]);
  });
});
