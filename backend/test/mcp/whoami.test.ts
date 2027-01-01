import { describe, expect, it } from 'vitest';
import { createMcp } from '../../src/mcp/server';
import { setupApi } from '../support/api';
import { ruled } from '../support/aws-rule';

type Api = ReturnType<typeof setupApi>;

async function whoami(api: Api, sub: string, access: 'off' | 'read' = 'read') {
  await api.db.putItem({ pk: `AISET#${sub}`, sk: 'ACCESS', access });
  const request = new Request('https://api.surftracker.example.com/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'whoami', arguments: {} } }),
  });
  const text = await (await createMcp(ruled(api.db).open)(request, { sub, clientId: 'test' })).text();
  const { result } = JSON.parse(text.startsWith('event:') ? text.split('\ndata: ')[1]! : text) as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return { body: JSON.parse(result.content[0]!.text) as unknown, isError: result.isError === true };
}

describe('whoami', () => {
  it('names the email the person signed in to the web app with', async () => {
    const api = setupApi();
    await api.call('GET', '/assistant-access', { as: 'u1', email: 'one@example.test' });
    await api.call('GET', '/assistant-access', { as: 'u2', email: 'two@example.test' });
    expect(await whoami(api, 'u1')).toEqual({ body: { email: 'one@example.test' }, isError: false });
  });

  it('keeps the email where no crewmate’s assistant can read it', async () => {
    const api = setupApi();
    await api.call('GET', '/assistant-access', { as: 'u1', email: 'one@example.test' });
    const holders = [...api.db.items.values()].filter((item) => item['email'] === 'one@example.test');
    expect(holders.map((item) => item.pk)).toEqual(['AISET#u1']);
  });

  it('is an error, not an empty answer, when the email is not known', async () => {
    const reply = await whoami(setupApi(), 'u1');
    expect(reply).toMatchObject({ isError: true, body: { error: 'not_found' } });
    expect(JSON.stringify(reply.body)).toContain('AI assistants');
  });

  it('says nothing while access is off', async () => {
    const api = setupApi();
    await api.call('GET', '/assistant-access', { as: 'u1', email: 'one@example.test' });
    expect(await whoami(api, 'u1', 'off')).toMatchObject({ isError: true, body: { error: 'access_off' } });
  });
});
