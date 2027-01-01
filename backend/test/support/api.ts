import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import type { LocationWithSpots, Rating, Spot } from '@surftracker/surf-core';
import { createApi } from '../../src/api';
import { createConditionsLookup } from '../../src/conditions/lookup';
import { ratingKey } from '../../src/db';
import { createMemoryDb } from '../../src/db-memory';
import { NOW, OMAHA, savedResponses } from './open-meteo-fake';

interface CallOptions {
  /** Signed-in user; null sends no token. */
  as?: string | null;
  /** The sign-in token's email claim, when it has one. */
  email?: string;
  body?: unknown;
  rawBody?: string;
}

/** The real handler over an in-memory table, saved Open-Meteo replies and a fixed clock. */
export function setupApi(fetchImpl = savedResponses(), now = NOW) {
  const db = createMemoryDb();
  const clock = { now };
  const conditions = createConditionsLookup({ db: () => db, fetch: fetchImpl, now: () => clock.now, timeoutMs: 30 });
  const handler = createApi({ db: () => db, conditions, now: () => clock.now });

  async function call(method: string, pathAndQuery: string, { as = 'u1', email, body, rawBody }: CallOptions = {}) {
    const [rawPath = '/', rawQueryString = ''] = pathAndQuery.split('?');
    const event = {
      rawPath,
      rawQueryString,
      body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
      isBase64Encoded: false,
      requestContext: { http: { method, path: rawPath }, ...(as === null ? {} : { authorizer: { jwt: { claims: { sub: as, ...(email && { email }) }, scopes: [] } } }) },
    } as unknown as APIGatewayProxyEventV2;
    const response = await handler(event);
    return { status: response.statusCode, body: (response.body ? JSON.parse(response.body) : undefined) as never };
  }

  /** Creates through the API and fails loudly, so a test never carries on from a broken start. */
  async function create<T>(path: string, body: unknown, as = 'u1'): Promise<T> {
    clock.now = new Date(clock.now.getTime() + 1); // Real records are never created at the same instant.
    const response = await call('POST', path, { body, as });
    if (response.status !== 201) throw new Error(`POST ${path}: ${response.status} ${JSON.stringify(response.body)}`);
    return response.body as T;
  }

  /** Takes away the spot every location starts with, so a test has only the spots it adds. */
  async function addLocation(name = 'Omaha', as = 'u1', over: object = {}): Promise<LocationWithSpots> {
    const location = await create<LocationWithSpots>('/locations', { name, ...OMAHA, ...over }, as);
    for (const { id } of location.spots) {
      const { status } = await call('DELETE', `/spots/${id}`, { as });
      if (status !== 204) throw new Error(`DELETE /spots/${id}: ${status}`);
    }
    return { ...location, spots: [] };
  }
  const addSpot = (locationId: string, over: object = {}, as = 'u1') =>
    create<Spot>(`/locations/${locationId}/spots`, { name: 'North end', ...OMAHA, ...over }, as);
  const addRating = (spotId: string, over: object = {}, as = 'u1') =>
    create<Rating>('/ratings', { spotId, at: '2025-01-14T20:00:00Z', size: 5, breaking: 4, worthTrip: 3, ...over }, as);
  /** A rating as saved before it was asked whether the surf was worth the trip. */
  async function addUnanswered(spotId: string, over: object = {}, as = 'u1'): Promise<Rating> {
    const rating = await addRating(spotId, over, as);
    const { pk, sk } = ratingKey(as, rating.id);
    const item = { ...(await db.getItem(pk, sk))! };
    delete item.worthTrip;
    await db.putItem(item);
    delete rating.worthTrip;
    return rating;
  }

  return { db, clock, call, addLocation, addSpot, addRating, addUnanswered, fetchImpl };
}
