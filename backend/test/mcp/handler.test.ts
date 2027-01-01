// Everything here goes through the real Lambda `handler`. Only the fetch of the pool's keys is replaced.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ISSUER, OTHER_APP, RESOURCE, SCOPE, jwkSet, makeKeys, makeToken, type Keys, type TokenOptions } from './tokens';

let keys: Keys;
let logs: string[];
let fetched: string[];
let keysAvailable: boolean;
let handler: typeof import('../../src/handlers/mcp').handler;

beforeAll(async () => {
  keys = await makeKeys();
});
beforeEach(async () => {
  [logs, fetched, keysAvailable] = [[], [], true];
  const set = await jwkSet(keys);
  vi.stubGlobal('fetch', async (url: string | URL) => {
    fetched.push(String(url));
    if (!keysAvailable) throw new TypeError('fetch failed');
    return Response.json(set);
  });
  vi.spyOn(console, 'log').mockImplementation((line: string) => void logs.push(line));
  const roles = { READ_ROLE_ARN: 'role/read', DATA_ROLE_ARN: 'role/data', TABLE_NAME: 'table' };
  for (const [name, value] of Object.entries({ ISSUER, RESOURCE, SCOPE, ...roles })) vi.stubEnv(name, value);
  // AWS itself is not there: the data scope is replaced by a person who has not turned access on.
  vi.doMock('../../src/mcp/user-scope', () => ({
    awsSettings: () => ({}),
    sessions: () => async (sub: string) => ({ sub, access: 'off', countCall: async () => 1, store: async () => ({}) }),
  }));
  vi.resetModules(); // A fresh handler, with no keys cached.
  ({ handler } = await import('../../src/handlers/mcp'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function send(method: string, path: string, headers: Record<string, string> = {}, body?: string) {
  const event = { rawPath: path, headers, requestContext: { http: { method } }, body, isBase64Encoded: false };
  return (await handler(event as unknown as APIGatewayProxyEventV2)) as { statusCode: number; headers: Record<string, string>; body: string };
}

const post = (message: unknown, token?: string, headers: Record<string, string> = {}) =>
  send(
    'POST',
    '/mcp',
    { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    typeof message === 'string' ? message : JSON.stringify(message),
  );

/** The JSON-RPC reply. The SDK frames replies to the 2025 protocols as a finished event stream. */
const rpc = (res: { body: string }) => JSON.parse(res.body.startsWith('event:') ? res.body.split('\ndata: ')[1]! : res.body);

const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
const callTool = (args: object) => ({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_places', arguments: args } });
const METADATA = 'https://api.surftracker.example.com/.well-known/oauth-protected-resource/mcp';

describe('sign-in', () => {
  it('accepts a token for its own address, using the keys of its own pool', async () => {
    const res = await post(LIST, await makeToken(keys));
    expect(res.statusCode).toBe(200);
    expect(fetched).toEqual([`${ISSUER}/.well-known/jwks.json`]);
  });

  it('with no token answers 401 and says where to sign in', async () => {
    const res = await post(LIST);
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toBe(`Bearer resource_metadata="${METADATA}", scope="${SCOPE}"`);
  });

  async function expectRefused(options: TokenOptions) {
    const token = await makeToken(keys, options);
    const res = await post(LIST, token);
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toContain('error="invalid_token"');
    expect(logs.join('')).not.toContain(token);
  }

  it('refuses an expired token', () => expectRefused({ expiresIn: Math.floor(Date.now() / 1000) - 600 }));
  it('refuses a token from the wrong issuer', () => expectRefused({ issuer: `${ISSUER}x` }));
  it('refuses a web app token', () => expectRefused({ omit: ['aud'], claims: { client_id: 'web-client' } }));
  it("refuses another app's token", () => expectRefused({ claims: { aud: OTHER_APP } }));
  it('refuses a token with a missing aud', () => expectRefused({ omit: ['aud'] }));

  it('answers 503, not 401, when the keys cannot be fetched', async () => {
    keysAvailable = false;
    const res = await post(LIST, await makeToken(keys));
    expect(res.statusCode).toBe(503);
    expect(res.headers['www-authenticate']).toBeUndefined();
  });

  it('serves the metadata without a token', async () => {
    const res = await send('GET', '/.well-known/oauth-protected-resource/mcp');
    expect(JSON.parse(res.body)).toEqual({
      resource: RESOURCE,
      authorization_servers: [ISSUER],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ['header'],
    });
  });
});

describe('requests', () => {
  it.each(['GET', 'DELETE'])('%s /mcp answers 405', async (method) => {
    const res = await send(method, '/mcp');
    expect([res.statusCode, res.headers['allow']]).toEqual([405, 'POST']);
  });

  it('refuses a batch with 400, so one request is never many calls', async () => {
    const res = await post([callTool({}), callTool({})], await makeToken(keys));
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('access_off');
  });

  // The SDK drops a byte order mark before parsing, so a body this code cannot read must not reach it.
  it('refuses a batch hidden behind a byte order mark', async () => {
    const res = await post(`\uFEFF${JSON.stringify([callTool({}), callTool({})])}`, await makeToken(keys));
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('access_off');
  });

  it('ends a request to listen for changes at once instead of holding the Lambda', { timeout: 3000 }, async () => {
    const meta = {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': {},
    };
    const listen = { jsonrpc: '2.0', id: 1, method: 'subscriptions/listen', params: { notifications: { toolsListChanged: true }, _meta: meta } };
    const res = await post(listen, await makeToken(keys), { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'subscriptions/listen' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('"notifications":{}');
  });

  it('refuses a body over 1 MB', async () => {
    expect((await post('x'.repeat(1_048_577), await makeToken(keys))).statusCode).toBe(413);
  });
});

describe('tools', () => {
  it('are listed for a signed-in person', async () => {
    const res = await post(LIST, await makeToken(keys));
    expect(rpc(res).result.tools.map((t: { name: string }) => t.name)).toEqual(['list_places', 'list_ratings', 'find_best_spots', 'get_forecast', 'whoami']);
  });

  // Claude uses both the 2026-07-28 protocol and the 2025 ones.
  it.each(['legacy', 'auto'] as const)('answers the official client that reading is not switched on (%s)', async (mode) => {
    const fetchHandler: typeof fetch = async (input, init) => {
      const req = new Request(input, init);
      const res = await send(req.method, new URL(req.url).pathname, Object.fromEntries(req.headers), await req.text());
      return new Response(res.body || null, { status: res.statusCode, headers: res.headers });
    };
    const client = new Client({ name: 'test', version: '1' }, mode === 'auto' ? { versionNegotiation: { mode } } : {});
    const authorization = `Bearer ${await makeToken(keys)}`;
    await client.connect(new StreamableHTTPClientTransport(new URL(RESOURCE), { fetch: fetchHandler, requestInit: { headers: { authorization } } }));
    const result = (await client.callTool({ name: 'list_places', arguments: {} })) as { isError: boolean; content: { text: string }[] };
    expect([result.isError, JSON.parse(result.content[0]!.text).error]).toEqual([true, 'access_off']);
    await client.close();
  });

  it('logs the tool, outcome and duration, and never the token, arguments or result', async () => {
    const token = await makeToken(keys, { claims: { sub: 'secret-sub' } });
    await post(callTool({ note: 'private words' }), token);
    // One line for the tool and one for the request.
    expect(logs.map((line) => JSON.parse(line))).toMatchObject([
      { evt: 'tool', tool: 'list_places', outcome: 'access_off', durationMs: expect.any(Number) },
      { tool: 'list_places', outcome: 'ok', durationMs: expect.any(Number) },
    ]);
    for (const secret of [token, 'private words', 'secret-sub']) expect(logs.join('')).not.toContain(secret);
  });
});
