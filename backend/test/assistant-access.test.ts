import { describe, expect, it } from 'vitest';
import { setupApi } from './support/api';

const reply = (access: string) => ({ status: 200, body: { access } });

describe('GET and PATCH /assistant-access', () => {
  it('is off for a new person, and reading it saves nothing', async () => {
    const { call, db } = setupApi();
    expect(await call('GET', '/assistant-access')).toEqual(reply('off'));
    expect(db.items.size).toBe(0);
  });

  it.each(['read', 'change', 'off'])('saves %s under a key of its own', async (access) => {
    const { call, db } = setupApi();
    expect(await call('PATCH', '/assistant-access', { body: { access, sub: 'u2', pk: 'x' } })).toEqual(reply(access));
    expect(await call('GET', '/assistant-access')).toEqual(reply(access));
    expect([...db.items.values()]).toEqual([{ pk: 'AISET#u1', sk: 'ACCESS', access }]);
  });

  it('is each person’s own', async () => {
    const { call } = setupApi();
    await call('PATCH', '/assistant-access', { body: { access: 'change' } });
    expect(await call('GET', '/assistant-access', { as: 'u2' })).toEqual(reply('off'));
    await call('PATCH', '/assistant-access', { as: 'u2', body: { access: 'read' } });
    expect(await call('GET', '/assistant-access')).toEqual(reply('change'));
  });

  it.each([{ access: 'write' }, { access: 'OFF' }, { access: true }, { access: null }, {}])('refuses %j and keeps what was there', async (body) => {
    const { call } = setupApi();
    await call('PATCH', '/assistant-access', { body: { access: 'read' } });
    expect(await call('PATCH', '/assistant-access', { body })).toMatchObject({ status: 400, body: { error: 'validation', field: 'access' } });
    expect(await call('GET', '/assistant-access')).toEqual(reply('read'));
  });

  it('remembers the email of the sign-in, for the assistant to name the account', async () => {
    const { call, db } = setupApi();
    const account = () => db.getItem('AISET#u1', 'ACCOUNT');
    await call('GET', '/assistant-access', { email: 'one@example.test' });
    expect(await account()).toMatchObject({ email: 'one@example.test' });
    await call('PATCH', '/assistant-access', { email: 'new@example.test', body: { access: 'read' } });
    expect(await account()).toMatchObject({ email: 'new@example.test' });
  });

  it('needs a signed-in person', async () => {
    const { call } = setupApi();
    expect((await call('GET', '/assistant-access', { as: null })).status).toBe(401);
  });

  it('reads a stored value it does not know as off', async () => {
    const { call, db } = setupApi();
    await db.putItem({ pk: 'AISET#u1', sk: 'ACCESS', access: 'everything' });
    expect(await call('GET', '/assistant-access')).toEqual(reply('off'));
  });
});
