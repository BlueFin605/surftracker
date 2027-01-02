/** What is checked before a tool runs: the person's setting and their calls today. */
import { describe, expect, it, vi } from 'vitest';
import * as z from 'zod/v4';
import { createMcp } from '../../src/mcp/server';
import { TOOLS, type Tool } from '../../src/mcp/tools';
import { setupApi } from '../support/api';
import { ruled } from '../support/aws-rule';

const NOW = new Date('2025-03-01T10:00:00Z');
const ran: object[] = [];
const READS = TOOLS.filter((t) => !t.writes).map((t) => t.name);
const WRITES = ['log_surf', 'change_rating', 'add_location', 'add_spot', 'change_location', 'change_spot', 'save_test'];
const WRITE: Tool = {
  name: 'save_test',
  title: 'Log a surf',
  description: 'A tool that writes.',
  args: { note: z.string() },
  writes: true,
  run: async (_store, args, who) => (ran.push({ args, who }), { saved: true }),
};

function setup(access?: string) {
  const api = setupApi();
  if (access) void api.db.putItem({ pk: 'AISET#ana', sk: 'ACCESS', access });
  const { open, denied } = ruled(api.db, () => NOW);
  const serve = createMcp(open, [...TOOLS, WRITE]);
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));

  async function rpc(method: string, params: object) {
    const request = new Request('https://api.surftracker.example.com/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const text = await (await serve(request, { sub: 'ana', clientId: 'test' })).text();
    return JSON.parse(text.startsWith('event:') ? text.split('\ndata: ')[1]! : text).result;
  }
  const names = async (): Promise<string[]> => (await rpc('tools/list', {})).tools.map((t: { name: string }) => t.name);
  async function call(name: string, args: object = {}) {
    const result = await rpc('tools/call', { name, arguments: args });
    return JSON.parse(result.content[0].text);
  }
  const count = () => api.db.items.get('AICALLS#ana|DAY#2025-03-01') ?? [...api.db.items.values()].find((i) => i.pk === 'AICALLS#ana');
  return { api, names, call, lines, denied, count };
}

describe('access', () => {
  it('off, as it starts: every tool says where to turn it on, and nothing is read or counted', async () => {
    const { api, names, call, count } = setup();
    await api.addLocation('Secret beach', 'ana');
    expect(await names()).toEqual(['list_places', 'list_ratings', 'find_best_spots', 'get_forecast', 'whoami']);
    for (const name of ['list_places', 'list_ratings', 'find_best_spots', 'get_forecast', 'whoami', 'save_test']) {
      expect(await call(name)).toEqual({ error: 'access_off', message: expect.stringContaining('Settings, then AI assistants') });
    }
    expect(count()).toBeUndefined();
  });

  it('read: the writing tool is not offered, and is refused if called', async () => {
    const { names, call, denied } = setup('read');
    ran.length = 0;
    expect(await names()).toEqual(['list_places', 'list_ratings', 'find_best_spots', 'get_forecast', 'whoami']);
    expect(await call('list_places')).toEqual({ places: [] });
    expect(await call('save_test', { note: 'x' })).toMatchObject({ error: 'read_only' });
    for (const name of WRITES) expect(await call(name), name).toMatchObject({ error: 'read_only' });
    expect([ran, denied]).toEqual([[], []]);
  });

  it('change: the writing tool is offered, and is told who is asking', async () => {
    const { names, call } = setup('change');
    ran.length = 0;
    expect((await names()).filter((name) => !READS.includes(name))).toEqual(WRITES);
    expect(await call('save_test', { note: 'x' })).toEqual({ saved: true });
    expect(ran).toEqual([{ args: { note: 'x' }, who: { sub: 'ana', canWrite: true } }]);
  });

  it('is read again on every call', async () => {
    const { api, call } = setup('read');
    expect(await call('list_places')).toEqual({ places: [] });
    await api.db.putItem({ pk: 'AISET#ana', sk: 'ACCESS', access: 'off' });
    expect(await call('list_places')).toMatchObject({ error: 'access_off' });
  });
});

describe('the daily limit', () => {
  it('lets the 1,000th call run and refuses the 1,001st', async () => {
    const { api, call, count } = setup('read');
    await api.db.addToCounter('AICALLS#ana', 'DAY#2025-03-01', 999, 0);
    expect(await call('list_places')).toEqual({ places: [] });
    expect(await call('list_places')).toMatchObject({ error: 'limit_reached' });
    expect(count()).toMatchObject({ count: 1001 });
  });
});

describe('arguments', () => {
  it('refuses one the tool does not have, in the same shape as other errors', async () => {
    const { call } = setup('read');
    expect(await call('list_places', { sub: 'bo' })).toEqual({ error: 'invalid_argument', message: 'Not usable: sub.' });
    expect(await call('list_places', { limit: 'many' })).toMatchObject({ error: 'invalid_argument' });
  });
});

describe('the log', () => {
  it('holds the tool, outcome and duration, and no argument or result', async () => {
    const { api, call, lines } = setup('read');
    await api.addLocation('Secret beach', 'ana');
    await call('list_places', { limit: 1 });
    await call('list_places', { sub: 'private words' });
    expect(lines.map((l) => JSON.parse(l))).toEqual([
      { evt: 'tool', tool: 'list_places', outcome: 'ok', durationMs: expect.any(Number) },
      { evt: 'tool', tool: 'list_places', outcome: 'invalid_argument', durationMs: expect.any(Number) },
    ]);
    expect(lines.join('')).not.toMatch(/Secret|private|ana/);
  });
});
