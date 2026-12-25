/**
 * Locations and spots.
 *   GET    /locations                 {locations: [location with its spots]}
 *   POST   /locations                 {name, lat, lon, surflineUrl?, swellmapUrl?} -> 201 location
 *   PATCH  /locations/{id}            any of those; null clears a link
 *   DELETE /locations/{id}            204, or 409 {ratingCount} until confirm=true when it has ratings
 *   POST   /locations/{id}/spots      {name, lat, lon, facingDeg?} -> 201 spot
 *   PATCH  /spots/{id}                any of those; null clears the facing direction
 *   DELETE /spots/{id}                as for a location
 */
import { randomUUID } from 'node:crypto';
import { LOCATION_FIELDS, SPOT_FIELDS, mergePatch, parseLocation, parseSpot, type Location, type Rating, type Spot } from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { HttpError, patchBody, route, valueOf, type RequestCtx, type Route } from '../router';
import { byCreated, createStore } from '../store';

/** FR2.4: ratings are only deleted along with a place once the person has seen how many there are. */
function requireConfirmation(query: RequestCtx['query'], ratings: readonly Rating[]): void {
  if (ratings.length > 0 && query.confirm !== 'true') throw new HttpError(409, 'confirm_required', { ratingCount: ratings.length });
}

export function placeRoutes({ db, now }: ApiDeps): Route[] {
  const storeFor = ({ sub }: RequestCtx) => createStore(db(), sub);

  return [
    route('GET', '/locations', async (ctx) => {
      const store = storeFor(ctx);
      const [locations, spots] = await Promise.all([store.locations(), store.spots()]);
      spots.sort(byCreated);
      const withSpots = locations.sort(byCreated).map((l) => ({ ...l, spots: spots.filter((s) => s.locationId === l.id) }));
      return { status: 200, body: { locations: withSpots } };
    }),

    route('POST', '/locations', async (ctx) => {
      const at = now().toISOString();
      const location: Location = { id: randomUUID(), ...valueOf(parseLocation(ctx.body)), createdAt: at, updatedAt: at };
      await storeFor(ctx).addLocation(location);
      return { status: 201, body: location };
    }),

    route('PATCH', '/locations/{id}', async (ctx) => {
      const store = storeFor(ctx);
      const { id, createdAt, ...current } = await store.location(ctx.params.id);
      const input = valueOf(parseLocation(mergePatch(current, patchBody(ctx.body), LOCATION_FIELDS)));
      const location: Location = { id, ...input, createdAt, updatedAt: now().toISOString() };
      await store.replaceLocation(location);
      return { status: 200, body: location };
    }),

    route('DELETE', '/locations/{id}', async (ctx) => {
      const store = storeFor(ctx);
      const location = await store.location(ctx.params.id);
      const [spots, ratings] = await Promise.all([store.spots(), store.ratings()]);
      const ownRatings = ratings.filter((r) => r.locationId === location.id);
      requireConfirmation(ctx.query, ownRatings);
      // The location goes last: if a delete fails part way, it is still there to delete again.
      await store.removeRatings(ownRatings);
      await store.removeSpots(spots.filter((s) => s.locationId === location.id));
      await store.removeLocations([location]);
      return { status: 204 };
    }),

    route('POST', '/locations/{id}/spots', async (ctx) => {
      const store = storeFor(ctx);
      const location = await store.location(ctx.params.id);
      const at = now().toISOString();
      const spot: Spot = { id: randomUUID(), locationId: location.id, ...valueOf(parseSpot(ctx.body)), createdAt: at, updatedAt: at };
      await store.addSpot(spot);
      return { status: 201, body: spot };
    }),

    route('PATCH', '/spots/{id}', async (ctx) => {
      const store = storeFor(ctx);
      const { id, locationId, createdAt, ...current } = await store.spot(ctx.params.id);
      const input = valueOf(parseSpot(mergePatch(current, patchBody(ctx.body), SPOT_FIELDS)));
      const spot: Spot = { id, locationId, ...input, createdAt, updatedAt: now().toISOString() };
      await store.replaceSpot(spot);
      return { status: 200, body: spot };
    }),

    route('DELETE', '/spots/{id}', async (ctx) => {
      const store = storeFor(ctx);
      const spot = await store.spot(ctx.params.id);
      const ratings = (await store.ratings()).filter((r) => r.spotId === spot.id);
      requireConfirmation(ctx.query, ratings);
      await store.removeRatings(ratings);
      await store.removeSpots([spot]);
      return { status: 204 };
    }),
  ];
}
