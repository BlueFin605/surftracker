// Everything between API Gateway and the MCP server. No gateway authorizer is in front of it, because a 401 has to say
// where to sign in: the token is checked here.
import type { Caller, VerifyResult } from './auth';

export interface Config {
  issuer: string;
  /** This app's MCP address, exact, no trailing slash. */
  resource: string;
  /** The one scope for this address: `<resource>/access`. */
  scope: string;
}

export interface Deps {
  config: Config;
  verify: (token: string) => Promise<VerifyResult>;
  serve: (request: Request, caller: Caller) => Promise<Response>;
  log: (line: string) => void;
}

export interface HttpRequest {
  method: string;
  path: string;
  /** Header names lower-case. */
  headers: Record<string, string | undefined>;
  body: string;
}

export interface HttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const MAX_BODY_BYTES = 1_048_576;

/** What a log line holds beside the status and duration. Never a token, an argument, a result or a user id. */
interface LogFields {
  outcome: 'ok' | 'refused' | 'error' | 'not_allowed' | 'metadata' | 'not_found';
  reason?: string;
  rpcMethod?: string | undefined;
  tool?: string | undefined;
  clientId?: string;
}

const json = (statusCode: number, value: unknown, headers: Record<string, string> = {}): HttpResponse => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  body: JSON.stringify(value),
});

/** Where the metadata is: the path-suffixed form, next to the API root (RFC 9728). */
const metadataUrl = (resource: string): URL => new URL(`/.well-known/oauth-protected-resource${new URL(resource).pathname}`, resource);

function unauthorized(config: Config, tokenPresented: boolean): HttpResponse {
  const parts = [`resource_metadata="${metadataUrl(config.resource).href}"`, `scope="${config.scope}"`];
  if (tokenPresented) parts.push('error="invalid_token"');
  return json(401, { error: tokenPresented ? 'invalid_token' : 'unauthorized' }, { 'www-authenticate': `Bearer ${parts.join(', ')}` });
}

const clip = (value: unknown): string | undefined => (typeof value === 'string' ? value.slice(0, 100) : undefined);

/** Whether the body is a batch or unreadable, and the two names worth logging. */
function peek(body: string): { batch?: boolean; unreadable?: boolean; rpcMethod?: string | undefined; tool?: string | undefined } {
  try {
    const message = JSON.parse(body) as { method?: unknown; params?: { name?: unknown } } | null;
    if (Array.isArray(message)) return { batch: true };
    const rpcMethod = clip(message?.method);
    return { rpcMethod, tool: rpcMethod === 'tools/call' ? clip(message?.params?.name) : undefined };
  } catch {
    // The SDK reads some bodies this cannot (it drops a byte order mark), and would run a batch hidden in one.
    return { unreadable: true };
  }
}

async function answer(req: HttpRequest, deps: Deps): Promise<[HttpResponse, LogFields]> {
  const { config } = deps;
  if (req.path === metadataUrl(config.resource).pathname && req.method === 'GET') {
    const metadata = {
      resource: config.resource,
      authorization_servers: [config.issuer],
      scopes_supported: [config.scope],
      bearer_methods_supported: ['header'],
    };
    return [json(200, metadata, { 'cache-control': 'public, max-age=300' }), { outcome: 'metadata' }];
  }
  if (req.path !== new URL(config.resource).pathname) return [json(404, { error: 'not_found' }), { outcome: 'not_found' }];
  // Before the token check: no stream (GET) or session to delete is ever offered.
  if (req.method !== 'POST') return [json(405, { error: 'method_not_allowed' }, { allow: 'POST' }), { outcome: 'not_allowed' }];
  if (Buffer.byteLength(req.body) > MAX_BODY_BYTES) return [json(413, { error: 'payload_too_large' }), { outcome: 'error', reason: 'too_large' }];

  const header = req.headers['authorization'];
  const token = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? '')?.[1];
  if (!token) return [unauthorized(config, header !== undefined), { outcome: 'refused', reason: header === undefined ? 'no_token' : 'malformed' }];

  let result: VerifyResult;
  try {
    result = await deps.verify(token);
  } catch {
    // Not a 401: that would tell the assistant to throw away a token that may be good.
    return [json(503, { error: 'temporarily_unavailable' }, { 'retry-after': '5' }), { outcome: 'error', reason: 'keys_unavailable' }];
  }
  if (!result.ok) return [unauthorized(config, true), { outcome: 'refused', reason: result.reason }];

  const { batch, unreadable, ...names } = peek(req.body);
  if (unreadable) return [json(400, { error: 'invalid_json' }), { outcome: 'error', reason: 'invalid_json' }];
  // The SDK would run up to 100 calls from one batch, past the throttle and any count of requests.
  if (batch) return [json(400, { error: 'batch_not_supported' }), { outcome: 'error', reason: 'batch' }];

  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined && !['authorization', 'content-length', 'host'].includes(name)) headers.set(name, value);
  }
  const response = await deps.serve(new Request(config.resource, { method: 'POST', headers, body: req.body }), result.claims);
  return [
    { statusCode: response.status, headers: { ...Object.fromEntries(response.headers), 'cache-control': 'no-store' }, body: await response.text() },
    { ...names, clientId: result.claims.clientId, outcome: response.status < 400 ? 'ok' : 'error' },
  ];
}

export async function route(req: HttpRequest, deps: Deps): Promise<HttpResponse> {
  const started = Date.now();
  let response: HttpResponse;
  let fields: LogFields;
  try {
    [response, fields] = await answer(req, deps);
  } catch {
    // Nothing from the error goes to the client or the log: it could hold request text.
    [response, fields] = [json(500, { error: 'internal_error' }), { outcome: 'error', reason: 'exception' }];
  }
  deps.log(JSON.stringify({ httpMethod: req.method, status: response.statusCode, durationMs: Date.now() - started, ...fields }));
  return response;
}
