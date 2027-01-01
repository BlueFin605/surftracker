import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import type { Checked } from '@surftracker/surf-core';

export interface RequestCtx {
  /** The signed-in person, from the verified login token only. */
  sub: string;
  /** The sign-in email, from the same token, when it has one. */
  email?: string;
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
}
export interface RouteResult {
  status: number;
  body?: unknown;
}
export type RouteHandler = (ctx: RequestCtx) => Promise<RouteResult>;
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface Route {
  method: Method;
  segments: string[];
  handler: RouteHandler;
}

/** An expected refusal. `details` joins the `error` code in the reply body. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'HttpError';
  }
}

export const notFound = (): HttpError => new HttpError(404, 'not_found');

/** The checked value, or a 400 that names the field and says what is wrong. */
export function valueOf<T>(checked: Checked<T>): T {
  if (checked.ok) return checked.value;
  throw new HttpError(400, 'validation', { field: checked.field, message: checked.message });
}

/** The body of a PATCH, which must be an object. */
export function patchBody(body: unknown): object {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'validation', { field: 'body', message: 'Send the details as an object.' });
  }
  return body;
}

/** Longest id accepted. Longer ones cannot exist, and could exceed the DynamoDB key limit. */
export const MAX_ID_LENGTH = 100;

const split = (path: string): string[] => path.split('/').filter(Boolean);

/** Patterns take `{name}` path parameters, e.g. `/spots/{id}`. */
export const route = (method: Method, pattern: string, handler: RouteHandler): Route => ({ method, segments: split(pattern), handler });

function matchPath(segments: string[], parts: string[]): Record<string, string> | undefined {
  if (segments.length !== parts.length) return undefined;
  const params: Record<string, string> = {};
  for (const [i, segment] of segments.entries()) {
    const part = parts[i] ?? '';
    if (!segment.startsWith('{')) {
      if (segment !== part) return undefined;
      continue;
    }
    if (part.length > MAX_ID_LENGTH) return undefined;
    try {
      params[segment.slice(1, -1)] = decodeURIComponent(part);
    } catch {
      return undefined; // Malformed escape: no such record.
    }
  }
  return params;
}

const json = (statusCode: number, body?: unknown): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

const claimsOf = (event: APIGatewayProxyEventV2): Record<string, unknown> =>
  (event.requestContext as { authorizer?: { jwt?: { claims?: Record<string, unknown> } } }).authorizer?.jwt?.claims ?? {};

function subOf(event: APIGatewayProxyEventV2): string {
  const { sub } = claimsOf(event);
  if (typeof sub !== 'string' || sub === '') throw new HttpError(401, 'unauthorized');
  return sub;
}

function bodyOf(event: APIGatewayProxyEventV2): unknown {
  if (!event.body) return undefined;
  const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

async function dispatch(routes: readonly Route[], event: APIGatewayProxyEventV2): Promise<RouteResult> {
  const sub = subOf(event);
  const { email } = claimsOf(event);
  // An empty segment ('//' or a trailing '/') is refused, so no path is another name for a route.
  if (event.rawPath.slice(1).split('/').includes('')) throw notFound();
  const parts = split(event.rawPath);
  for (const { method, segments, handler } of routes) {
    const params = method === event.requestContext.http.method.toUpperCase() ? matchPath(segments, parts) : undefined;
    if (!params) continue;
    const query = Object.fromEntries(new URLSearchParams(event.rawQueryString ?? ''));
    return handler({ sub, ...(typeof email === 'string' && email !== '' && { email }), params, query, body: bodyOf(event) });
  }
  throw notFound();
}

export type ApiHandler = (event: APIGatewayProxyEventV2) => Promise<APIGatewayProxyStructuredResultV2>;

export const createHandler =
  (routes: readonly Route[]): ApiHandler =>
  async (event) => {
    try {
      const { status, body } = await dispatch(routes, event);
      return json(status, body);
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.code, ...err.details });
      console.error(err);
      return json(500, { error: 'internal' });
    }
  };
