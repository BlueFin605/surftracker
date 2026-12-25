// API Lambda entry (built to dist/api/index.js): the routes wired to DynamoDB, Open-Meteo and the real clock.
import { createApi } from '../api';
import { createConditionsLookup } from '../conditions/lookup';
import { getDb } from '../db';

const now = (): Date => new Date();

export const handler = createApi({ db: getDb, now, conditions: createConditionsLookup({ db: getDb, fetch: globalThis.fetch, now }) });
