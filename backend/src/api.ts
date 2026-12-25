import type { ConditionsLookup } from './conditions/lookup';
import type { Db } from './db';
import { createHandler, type ApiHandler } from './router';
import { placeRoutes } from './routes/places';

/** Everything the routes need from outside. Tests pass doubles; `handlers/api.ts` passes the real ones. */
export interface ApiDeps {
  db: () => Db;
  conditions: ConditionsLookup;
  now: () => Date;
}

export const createApi = (deps: ApiDeps): ApiHandler => createHandler([...placeRoutes(deps)]);
