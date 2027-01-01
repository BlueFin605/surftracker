/**
 * Local development only: the MCP server on the local API's port, over the local table. The token is read and not
 * checked, and no AWS role is assumed, so the local server must never be reachable from outside. Never bundled.
 */
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import type { Request } from 'express';
import type { Db } from './db';
import { claimsFromToken } from './local-adapter';
import { route, type Deps } from './mcp/http';
import { createMcp } from './mcp/server';
import { sessions } from './mcp/user-scope';

export type LocalMcp = (req: Pick<Request, 'method' | 'path' | 'headers' | 'body'>) => Promise<APIGatewayProxyStructuredResultV2>;

export function createLocalMcp({ db, fetch, now, resource }: { db: () => Db; fetch: typeof globalThis.fetch; now: () => Date; resource: string }): LocalMcp {
  const open = sessions({
    readRoleArn: 'local-read',
    dataRoleArn: 'local-data',
    assume: async () => ({ accessKeyId: 'local', secretAccessKey: 'local', sessionToken: 'local', expiration: new Date(now().getTime() + 900_000) }),
    connect: () => db(),
    fetch,
    now,
  });
  const deps: Deps = {
    config: { issuer: 'https://sign-in.example.com/local', resource, scope: `${resource}/access` },
    async verify(token) {
      const claims = claimsFromToken(`Bearer ${token}`);
      return claims ? { ok: true, claims: { sub: claims.sub, clientId: 'local' } } : { ok: false, reason: 'malformed' };
    },
    serve: createMcp(open),
    log: (line) => console.log(line),
  };
  return ({ method, path, headers, body }) =>
    route(
      {
        method,
        path,
        headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : value])),
        body: Buffer.isBuffer(body) ? body.toString('utf8') : '',
      },
      deps,
    );
}
