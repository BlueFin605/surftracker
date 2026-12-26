/**
 * Locations and spots.
 *   GET    /locations                 {locations: [location with its spots]}
 *   POST   /locations                 {name, lat, lon, forecastLinks?: [{site, url}], surfcams?: [{name?, url}], facingDeg?} -> 201 location with its first spot,
 *                                 which has the same name and pin, and the facing direction
 *   PATCH  /locations/{id}            any of those but the direction; a list replaces the one before, and null clears it
 *   DELETE /locations/{id}            204, or 409 {ratingCount} until confirm=true when it has ratings
 *   POST   /locations/{id}/spots      {name, lat, lon, facingDeg?} -> 201 spot
 *   PATCH  /spots/{id}                any of those; null clears the facing direction
 *   DELETE /spots/{id}                as for a location
 * In a crew these are the crew's places, which any member may add or change. One where someone else has ratings cannot
 * be deleted: 409 in_use.
 */
import { randomUUID } from 'node:crypto';
import { LOCATION_FIELDS, SPOT_FIELDS, mergePatch, parseLocation, parseNewLocation, parseSpot, type Location, type LocationWithSpots, type Rating, type Spot } from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { openStore, type Store } from '../crew';
import type { Places } from '../crew-places';
import { HttpError, patchBody, route, valueOf, type RequestCtx, type Route } from '../router';
import { byCreated } from '../store';

/** Each location with its spots, oldest first. */
export function withSpots({ locations, spots }: Places): LocationWithSpots[] {
  const inOrder = [...spots].sort(byCreated);
  return [...locations].sort(byCreated).map((l) => ({ ...l, spots: inOrder.filter((s) => s.locationId === l.id) }));
}

/** FR2.4: ratings are only deleted along with a place once the person has seen how many there are. */
function requireConfirmation(query: RequestCtx['query'], ratings: readonly Rating[]): void {
  if (ratings.length > 0 && query.confirm !== 'true') throw new HttpError(409, 'confirm_required', { ratingCount: ratings.length });
}

/** The person's own ratings at a place, once it is sure that nobody else has any there. */
async function ratingsToDelete(store: Store, isThere: (rating: Rating) => boolean): Promise<Rating[]> {
  const [ratings, crewRatings] = await Promise.all([store.ratings(), store.crewRatings()]);
  if (crewRatings.some(isThere)) throw new HttpError(409, 'in_use');
  return ratings.filter(isThere);
}

export function placeRoutes({ db, now }: ApiDeps): Route[] {
  const storeFor = ({ sub }: RequestCtx) => openStore(db(), sub);

  return [
    route('GET', '/locations', async (ctx) => {
      const store = await storeFor(ctx);
      const [locations, spots] = await Promise.all([store.locations(), store.spots()]);
      return { status: 200, body: { locations: withSpots({ locations, spots }) } };
    }),

    route('POST', '/locations', async (ctx) => {
      const at = now().toISOString();
      const { facingDeg, ...input } = valueOf(parseNewLocation(ctx.body));
      const store = await storeFor(ctx);
      const added = { ...store.addedBy, createdAt: at, updatedAt: at };
      const location: Location = { id: randomUUID(), ...input, ...added };
      const { name, lat, lon } = input;
      const spot: Spot = { id: randomUUID(), locationId: location.id, name, lat, lon, facingDeg, ...added };
      await store.addLocationWithSpot(location, spot);
      return { status: 201, body: { ...location, spots: [spot] } satisfies LocationWithSpots };
    }),

    route('PATCH', '/locations/{id}', async (ctx) => {
      const store = await storeFor(ctx);
      const { id, createdAt, addedBy, ...current } = await store.location(ctx.params.id);
      const input = valueOf(parseLocation(mergePatch(current, patchBody(ctx.body), LOCATION_FIELDS)));
      const location: Location = { id, ...input, addedBy, createdAt, updatedAt: now().toISOString() };
      await store.replaceLocation(location);
      return { status: 200, body: location };
    }),

    route('DELETE', '/locations/{id}', async (ctx) => {
      const store = await storeFor(ctx);
      const location = await store.location(ctx.params.id);
      const [spots, ownRatings] = await Promise.all([store.spots(), ratingsToDelete(store, (r) => r.locationId === location.id)]);
      requireConfirmation(ctx.query, ownRatings);
      // The location goes last: if a delete fails part way, it is still there to delete again.
      await store.removeRatings(ownRatings);
      await store.removeSpots(spots.filter((s) => s.locationId === location.id));
      await store.removeLocations([location]);
      return { status: 204 };
    }),

    route('POST', '/locations/{id}/spots', async (ctx) => {
      const store = await storeFor(ctx);
      const location = await store.location(ctx.params.id);
      const at = now().toISOString();
      const spot: Spot = { id: randomUUID(), locationId: location.id, ...valueOf(parseSpot(ctx.body)), ...store.addedBy, createdAt: at, updatedAt: at };
      await store.addSpot(spot);
      return { status: 201, body: spot };
    }),

    route('PATCH', '/spots/{id}', async (ctx) => {
      const store = await storeFor(ctx);
      const { id, locationId, createdAt, addedBy, ...current } = await store.spot(ctx.params.id);
      const input = valueOf(parseSpot(mergePatch(current, patchBody(ctx.body), SPOT_FIELDS)));
      const spot: Spot = { id, locationId, ...input, addedBy, createdAt, updatedAt: now().toISOString() };
      await store.replaceSpot(spot);
      return { status: 200, body: spot };
    }),

    route('DELETE', '/spots/{id}', async (ctx) => {
      const store = await storeFor(ctx);
      const spot = await store.spot(ctx.params.id);
      const ratings = await ratingsToDelete(store, (r) => r.spotId === spot.id);
      requireConfirmation(ctx.query, ratings);
      await store.removeRatings(ratings);
      await store.removeSpots([spot]);
      return { status: 204 };
    }),
  ];
}
