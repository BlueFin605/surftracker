/** How far into the table the server gets, and when. Every read goes through the data role's real policy. */
import type { Invite } from '@surftracker/surf-core';
import { describe, expect, it } from 'vitest';
import { openReadStore } from '../../src/crew';
import { sessions } from '../../src/mcp/user-scope';
import { setupApi } from '../support/api';
import { DATA_ROLE, READ_ROLE, ruled } from '../support/aws-rule';

type Api = ReturnType<typeof setupApi>;

async function crewOfTwo(api: Api): Promise<{ bo: string }> {
  await api.call('POST', '/crew', { as: 'ana', body: { name: 'Ana' } });
  const { invite } = (await api.call('POST', '/crew/invites', { as: 'ana' })).body as Invite;
  await api.call('POST', '/crew/join', { as: 'bo', body: { invite, name: 'Bo' } });
  const { crew } = (await api.call('GET', '/crew', { as: 'ana' })).body as { crew: { members: { id: string; name: string }[] } };
  return { bo: crew.members.find((m) => m.name === 'Bo')!.id };
}

const allow = (api: Api, sub: string, access: 'read' | 'change') => api.db.putItem({ pk: `AISET#${sub}`, sk: 'ACCESS', access });

describe('the data scope', () => {
  it('opens the person, then their crew, then the other members, each on the last one', async () => {
    const api = setupApi();
    await crewOfTwo(api);
    await allow(api, 'ana', 'read');
    const { open, assumed, denied } = ruled(api.db);
    const store = await (await open('ana')).store();
    await store.locations();
    await store.crewRatings();
    expect(denied).toEqual([]);
    expect(assumed.map((a) => [a.role, Object.keys(a.tags)])).toEqual([
      [READ_ROLE, ['userId']],
      [READ_ROLE, ['userId', 'crewId']],
      [READ_ROLE, ['userId', 'crewId', 'm1']],
    ]);
  });

  it('assumes once for reads made at the same time', async () => {
    const api = setupApi();
    await allow(api, 'ana', 'read');
    const { open, assumed } = ruled(api.db);
    const session = await open('ana');
    const store = await session.store();
    await Promise.all([store.ratings(), store.locations(), store.spots(), session.countCall()]);
    expect(assumed).toHaveLength(1);
  });

  it('uses the role that may write only once the person allows changes', async () => {
    const api = setupApi();
    await allow(api, 'ana', 'change');
    const { open, assumed } = ruled(api.db);
    const session = await open('ana');
    await session.countCall();
    expect([session.access, assumed.map((a) => a.role)]).toEqual(['change', [READ_ROLE, DATA_ROLE]]);
  });

  it('refuses a removed member on the next call, though credentials are cached', async () => {
    const api = setupApi();
    const { bo } = await crewOfTwo(api);
    await api.addLocation('Bo only', 'bo');
    await allow(api, 'ana', 'read');
    const { open, assumed, denied } = ruled(api.db);
    await (await open('ana')).store();
    const before = assumed.length;
    await (await open('ana')).store();
    expect(assumed.length).toBe(before); // Nothing changed, so nothing is assumed again.

    await api.call('DELETE', `/crew/members/${bo}`, { as: 'ana' });
    const asked: string[] = [];
    const spy = { ...api.db, getItem: (pk: string, sk: string) => (asked.push(pk), api.db.getItem(pk, sk)), queryItems: (pk: string, prefix: string) => (asked.push(pk), api.db.queryItems(pk, prefix)) };
    const after = ruled(spy);
    const store = await (await after.open('ana')).store();
    await store.crewRatings();
    expect(after.assumed.some((a) => Object.values(a.tags).includes('bo'))).toBe(false);
    expect(asked.filter((pk) => pk.endsWith('#bo'))).toEqual([]);
    expect([...denied, ...after.denied]).toEqual([]);
  });

  it('opens nothing of a crew for a membership that names someone else’s place in it', async () => {
    const api = setupApi();
    await crewOfTwo(api);
    const real = (await api.db.getItem('MEMBER#ana', 'CREW'))!;
    await api.db.putItem({ ...real, pk: 'MEMBER#eve' });
    await allow(api, 'eve', 'read');
    const { open, assumed, denied } = ruled(api.db);
    const store = await (await open('eve')).store();
    await store.locations();
    expect(denied).toEqual([]);
    // The crew was opened to read its record, which does not name them: no member of it is ever asked for.
    expect(assumed.map((a) => Object.keys(a.tags))).toEqual([['userId'], ['userId', 'crewId']]);
    expect(await store.crewRatings()).toEqual([]);
  });

  it.each([
    ['read role', { readRoleArn: '' }],
    ['data role', { dataRoleArn: '' }],
  ])('refuses to run without the %s', (_name, without) => {
    const { settings } = ruled(setupApi().db);
    expect(() => sessions({ ...settings, ...without })).toThrow('not configured');
  });

  it('cannot be read through without the policy allowing it', async () => {
    const api = setupApi();
    const { settings } = ruled(api.db);
    const credentials = await settings.assume(READ_ROLE, 'x', { userId: 'ana' });
    await expect(openReadStore(settings.connect(credentials), 'someone-else')).rejects.toThrow('not allowed');
  });
});
