/** Local development only: Express requests to API Gateway (HTTP API v2) events, and Lambda results back again. */
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import type { Request, Response } from 'express';

/**
 * The `sub` of a development token, or undefined when the token is not one. The signature is NOT checked: in AWS the
 * API Gateway login authorizer verifies the token before the Lambda runs, and this file is never deployed.
 */
export function subFromToken(authorization: string | undefined): string | undefined {
  const payload = /^Bearer [^.]*\.([^.]+)\./i.exec(authorization ?? '')?.[1];
  if (!payload) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: unknown } | null;
    return typeof claims?.sub === 'string' ? claims.sub : undefined;
  } catch {
    return undefined; // Not a token: the request is treated as signed out.
  }
}

/** Only the fields the router reads. */
export function toLambdaEvent(req: Pick<Request, 'originalUrl' | 'path' | 'method' | 'body' | 'headers'>): APIGatewayProxyEventV2 {
  const sub = subFromToken(req.headers.authorization);
  const body: unknown = req.body;
  const event = {
    rawPath: req.path,
    rawQueryString: req.originalUrl.split('?')[1] ?? '',
    headers: {},
    body: Buffer.isBuffer(body) && body.length > 0 ? body.toString('base64') : undefined,
    isBase64Encoded: true,
    requestContext: {
      http: { method: req.method, path: req.path },
      ...(sub === undefined ? {} : { authorizer: { jwt: { claims: { sub }, scopes: [] } } }),
    },
  };
  return event as unknown as APIGatewayProxyEventV2;
}

export function sendLambdaResult(res: Response, result: APIGatewayProxyStructuredResultV2): void {
  res.status(result.statusCode ?? 200);
  for (const [name, value] of Object.entries(result.headers ?? {})) res.setHeader(name, String(value));
  res.send(result.body ?? '');
}
