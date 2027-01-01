/**
 * Local development server: Express in front of the same routes the Lambdas run. Never bundled (the build only takes
 * src/handlers). Listens on 127.0.0.1 only, because it does not verify tokens.
 */
import { pathToFileURL } from 'node:url';
import express from 'express';
import { createApi } from './api';
import { createConditionsLookup } from './conditions/lookup';
import { getDb } from './db';
import { fixtureFetch } from './fixture-fetch';
import { sendLambdaResult, toLambdaEvent } from './local-adapter';
import { createLocalMcp, type LocalMcp } from './local-mcp';
import type { ApiHandler } from './router';

export const DEFAULT_PORT = 3020;
const DEFAULT_ORIGIN = 'http://localhost:5183';

export function createApp(handler: ApiHandler, allowedOrigin = process.env.ALLOWED_ORIGIN ?? DEFAULT_ORIGIN, mcp?: LocalMcp): express.Express {
  const app = express();
  app.use((req, res, next) => {
    res.setHeader('access-control-allow-origin', allowedOrigin);
    res.setHeader('access-control-allow-headers', 'authorization,content-type');
    res.setHeader('access-control-allow-methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') res.sendStatus(204);
    else next();
  });
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.use(express.raw({ type: () => true, limit: '1mb' }));
  if (mcp) {
    app.all(['/mcp', '/.well-known/oauth-protected-resource/mcp'], async (req, res) => {
      sendLambdaResult(res, await mcp(req));
    });
  }
  app.use(async (req, res) => {
    sendLambdaResult(res, await handler(toLambdaEvent(req)));
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const now = (): Date => new Date();
  const saved = fixtureFetch();
  const fetch = saved ?? globalThis.fetch;
  const conditions = createConditionsLookup({ db: getDb, fetch, now });
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  const mcp = createLocalMcp({ db: getDb, fetch, now, resource: `http://127.0.0.1:${port}/mcp` });
  createApp(createApi({ db: getDb, conditions, now }), undefined, mcp).listen(port, '127.0.0.1', (err) => {
    if (err) throw err;
    console.log(`surftracker API on http://127.0.0.1:${port}, conditions from ${saved ? 'saved replies' : 'Open-Meteo'}`);
  });
}
