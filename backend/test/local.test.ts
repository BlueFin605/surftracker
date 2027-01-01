import { readFileSync, readdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb } from '../src/db-memory';
import { fixtureFetch } from '../src/fixture-fetch';
import { createApp } from '../src/local';
import { claimsFromToken } from '../src/local-adapter';
import { createLocalMcp } from '../src/local-mcp';
import type { ApiHandler } from '../src/router';

const ON = { NODE_ENV: 'development', SURFTRACKER_FIXTURE_FORECAST: '1' };
const now = () => new Date('2026-12-25T08:00:00Z');

describe('saved-forecast mode', () => {
  it.each([{}, { NODE_ENV: 'development' }, { SURFTRACKER_FIXTURE_FORECAST: '1' }, { ...ON, NODE_ENV: 'production' }])('is off for %j', (env) => {
    expect(fixtureFetch(env)).toBeUndefined();
  });

  it('answers any date with the recorded day, moved to that date', async () => {
    const answer = async (host: string, date: string) => {
      const response = await fixtureFetch(ON, now)!(`https://${host}/v1/x?start_date=${date}&end_date=${date}`);
      return ((await response.json()) as { hourly: Record<string, (number | null)[]> }).hourly;
    };
    const coming = await answer('marine-api.open-meteo.com', '2026-12-30');
    expect(coming.time![0]).toBe(Date.parse('2026-12-29T11:00:00Z') / 1000);
    expect(coming.swell_wave_height_marine_best_match![9]).toBe(0.54);
    expect((await answer('marine-api.open-meteo.com', '2027-01-08')).swell_wave_height_marine_best_match![9]).toBeNull();
    expect((await answer('api.open-meteo.com', '2024-03-01')).wind_speed_10m![9]).toBe(13.2);
  });

  it('joins days in a row into one reply', async () => {
    const response = await fixtureFetch(ON, now)!('https://marine-api.open-meteo.com/v1/x?start_date=2026-12-30&end_date=2027-01-05');
    const { hourly } = (await response.json()) as { hourly: Record<string, (number | null)[]> };
    expect(hourly.time).toHaveLength(7 * 24);
    expect(hourly.time![24]! - hourly.time![0]!).toBe(86_400);
    expect([hourly.swell_wave_height_marine_best_match![9], hourly.swell_wave_height_marine_best_match![6 * 24 + 9]]).toEqual([0.54, null]);
  });

  it('gives a list for several places and a single object for one, like the service', async () => {
    const answer = async (latitude: string) => {
      const query = new URLSearchParams({ start_date: '2026-12-30', end_date: '2026-12-30', latitude });
      return (await fixtureFetch(ON, now)!(`https://marine-api.open-meteo.com/v1/marine?${query}`)).json();
    };
    const one = await answer('-36.34');
    expect(one).toHaveProperty('hourly.swell_wave_height_marine_best_match');
    expect(await answer('-36.34,-36.84')).toEqual([one, one]);
  });

  it('is imported only by the local server, never by deployed code', () => {
    const src = new URL('../src/', import.meta.url);
    const localOnly = ['local.ts', 'local-adapter.ts', 'local-mcp.ts', 'fixture-fetch.ts'];
    const deployed = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts') && !localOnly.includes(file));
    expect(deployed.length).toBeGreaterThan(localOnly.length);
    for (const file of deployed) {
      expect(readFileSync(new URL(file.replaceAll('\\', '/'), src), 'utf8'), file).not.toMatch(/['"][^'"]*\/(local|local-adapter|local-mcp|fixture-fetch)['"]/);
    }
  });
});

it('the built Lambdas hold none of the local server, whose tokens are not checked', async () => {
  const handlers = new URL('../src/handlers/', import.meta.url);
  const { metafile } = await build({
    entryPoints: readdirSync(handlers).map((file) => fileURLToPath(new URL(file, handlers))),
    bundle: true,
    platform: 'node',
    write: false,
    metafile: true,
    outdir: 'unused',
  });
  const inputs = Object.keys(metafile.inputs);
  expect(inputs.some((file) => file.endsWith('src/mcp/auth.ts'))).toBe(true);
  expect(inputs.filter((file) => /src\/(local|fixture-fetch)/.test(file))).toEqual([]);
});

const token = (claims: unknown) => `Bearer e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.dev`;

describe('the local server', () => {
  const ORIGIN = 'http://localhost:5183';
  let close = (): void => {};
  afterEach(() => close());

  async function serve() {
    const db = createMemoryDb();
    const handler = vi.fn<ApiHandler>(async () => ({ statusCode: 201, headers: { 'x-from': 'handler' }, body: '{"id":"1"}' }));
    const mcp = createLocalMcp({ db: () => db, fetch: fixtureFetch(ON, now)!, now, resource: 'http://127.0.0.1:3020/mcp' });
    const server = createApp(handler, ORIGIN, mcp).listen(0, '127.0.0.1');
    close = () => server.close();
    await new Promise((resolve) => server.once('listening', resolve));
    return { handler, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  }

  it('hands the request to the API as a Lambda event and gives its answer back', async () => {
    const { handler, url } = await serve();
    const response = await fetch(`${url}/locations?at=now&x=1`, { method: 'POST', headers: { authorization: token({ sub: 'u1' }) }, body: '{"name":"Omaha"}' });
    expect([response.status, response.headers.get('x-from'), await response.text()]).toEqual([201, 'handler', '{"id":"1"}']);
    expect(handler).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        rawPath: '/locations',
        rawQueryString: 'at=now&x=1',
        body: Buffer.from('{"name":"Omaha"}').toString('base64'),
        isBase64Encoded: true,
        requestContext: { http: { method: 'POST', path: '/locations' }, authorizer: { jwt: { claims: { sub: 'u1' }, scopes: [] } } },
      }),
    );
  });

  it('sends no user and no body when the request has none', async () => {
    const { handler, url } = await serve();
    await fetch(`${url}/locations`);
    expect(handler.mock.calls[0]![0]).toMatchObject({ body: undefined, rawQueryString: '', requestContext: { http: { method: 'GET', path: '/locations' } } });
    expect(handler.mock.calls[0]![0].requestContext).not.toHaveProperty('authorizer');
  });

  it('serves the MCP server beside the API, and sends someone with no token to sign in', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { handler, url } = await serve();
    expect(await (await fetch(`${url}/.well-known/oauth-protected-resource/mcp`)).json()).toMatchObject({ resource: 'http://127.0.0.1:3020/mcp' });
    const list = (headers: Record<string, string>) =>
      fetch(`${url}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
    expect((await list({})).status).toBe(401);
    expect(await (await list({ authorization: token({ sub: 'u1' }) })).text()).toContain('find_best_spots');
    expect(handler).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('answers preflight, health and oversized requests without the API', async () => {
    const { handler, url } = await serve();
    const preflight = await fetch(`${url}/locations`, { method: 'OPTIONS' });
    expect([preflight.status, preflight.headers.get('access-control-allow-origin')]).toEqual([204, ORIGIN]);
    expect(await (await fetch(`${url}/health`)).json()).toEqual({ status: 'ok' });
    expect((await fetch(`${url}/locations`, { method: 'POST', body: 'x'.repeat(1024 * 1024 + 1) })).status).toBe(413);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('claimsFromToken', () => {
  it('reads the user and email of a development token and treats anything else as signed out', () => {
    expect(claimsFromToken(token({ sub: 'u1' }))).toEqual({ sub: 'u1' });
    expect(claimsFromToken(token({ sub: 'u1', email: 'one@example.test' }))).toEqual({ sub: 'u1', email: 'one@example.test' });
    for (const bad of [undefined, 'Bearer nonsense', 'Bearer a.b.c', token({}), token(null)]) expect(claimsFromToken(bad)).toBeUndefined();
  });
});
