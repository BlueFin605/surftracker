import type { ConditionsLookup } from './conditions/lookup';
import type { Db } from './db';
import { createHandler, type ApiHandler } from './router';
import { assistantAccessRoutes } from './routes/assistant-access';
import { crewRoutes } from './routes/crew';
import { forecastRoutes } from './routes/forecast';
import { placeRoutes } from './routes/places';
import { profileRoutes } from './routes/profile';
import { ratingRoutes } from './routes/ratings';

/** Everything the routes need from outside. Tests pass doubles; `handlers/api.ts` passes the real ones. */
export interface ApiDeps {
  db: () => Db;
  conditions: ConditionsLookup;
  now: () => Date;
}

export const createApi = (deps: ApiDeps): ApiHandler =>
  createHandler([...placeRoutes(deps), ...ratingRoutes(deps), ...forecastRoutes(deps), ...profileRoutes(deps), ...crewRoutes(deps), ...assistantAccessRoutes(deps)]);
