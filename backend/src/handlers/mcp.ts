// MCP Lambda entry (built to dist/mcp/index.js). Its role has no access to any data, so the tools answer access_off.
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { createRemoteJWKSet } from 'jose';
import { verifyAccessToken } from '../mcp/auth';
import { route, type Deps } from '../mcp/http';
import { createMcp } from '../mcp/server';
import { ToolError } from '../mcp/tools';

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
  // Opening a person's records comes with the data role and the access setting. Until then nothing is read.
  serve: createMcp(async () => {
    throw new ToolError('access_off', 'Reading your Surf Tracker data from an assistant is not switched on yet.');
  }),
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
