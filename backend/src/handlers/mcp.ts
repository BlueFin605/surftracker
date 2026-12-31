// MCP Lambda entry (built to dist/mcp/index.js). Its role has no access to any data.
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { createRemoteJWKSet } from 'jose';
import { verifyAccessToken } from '../mcp/auth';
import { route, type Deps } from '../mcp/http';
import { createMcp } from '../mcp/server';

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

const config = { issuer: need('ISSUER'), resource: need('RESOURCE'), scope: need('SCOPE') };
const jwks = createRemoteJWKSet(new URL(`${config.issuer}/.well-known/jwks.json`));

const deps: Deps = {
  config,
  verify: (token) => verifyAccessToken(token, { issuer: config.issuer, resource: config.resource, jwks }),
  serve: createMcp(),
  log: (line) => console.log(line),
};

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  const raw = event.body ?? '';
  return route(
    {
      method: event.requestContext.http.method.toUpperCase(),
      path: event.rawPath,
      headers: Object.fromEntries(Object.entries(event.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])),
      body: event.isBase64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw,
    },
    deps,
  );
}
