/**
 * Ratings and the conditions that fill them in.
 *   GET    /ratings?locationId=       {ratings: [...], crewRatings: [...]} newest first; every one when locationId is left out
 *   POST   /ratings                   {spotId, at, size, breaking, worthTrip, note?, corrections?, siteRatings?: [{site, rating}]} -> 201 rating; worthTrip is 1 to 5
 *   PATCH  /ratings/{id}              any of those; null clears an optional field (worthTrip is not one, so a rating from before it was asked needs it here), corrections and site ratings are replaced as a whole
 *   DELETE /ratings/{id}              204
 *   GET    /ratings/{id}/day          every hour of the rating's day at its location, as kept when it was saved; also for a crew member's
 *   GET    /conditions?locationId=&at= {status, conditions, day}
 * `lookedUp` is always the server's own lookup: a value sent by the browser is ignored. A failed lookup leaves it
 * empty and never stops a rating from being saved. `crewRatings` are other people's, each with `by`. Only a rating's owner
 * can change or delete it: to anyone else it is not found.
 */
import { randomUUID } from 'node:crypto';
import { mergePatch, newestFirst, parseIsoTime, parseRating, RATING_FIELDS, type ForecastDay, type Rating, type SurfLog } from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { openStore, type Store } from '../crew';
import { patchBody, route, valueOf, type RequestCtx, type Route } from '../router';

/** A failure is only logged: the rating matters more, and GET /ratings/{id}/day tries again. */
async function keepDay(store: Store, rating: Rating, day: ForecastDay): Promise<void> {
  try {
    await store.saveRatingDay(rating, day);
  } catch (err: unknown) {
    console.error("A rating's day could not be kept", err);
  }
}

export function ratingRoutes({ db, now, conditions }: ApiDeps): Route[] {
  const storeFor = ({ sub }: RequestCtx) => openStore(db(), sub);
  /** A lookup can take seconds. In that time the person can be removed from their crew, or the spot deleted: then it is not found. */
  const storeAfterLookup = async (ctx: RequestCtx, spotId: string): Promise<Store> => {
    const store = await storeFor(ctx);
    await store.spot(spotId);
    return store;
  };

  return [
    route('GET', '/ratings', async (ctx) => {
      const { locationId } = ctx.query;
      const store = await storeFor(ctx);
      const [ratings, crewRatings] = await Promise.all([store.ratings(), store.crewRatings()]);
      const wanted = <R extends Rating>(all: R[]): R[] => all.filter((r) => locationId === undefined || r.locationId === locationId).sort(newestFirst);
      const body: SurfLog = { ratings: wanted(ratings), crewRatings: wanted(crewRatings) };
      return { status: 200, body };
    }),

    route('POST', '/ratings', async (ctx) => {
      const store = await storeFor(ctx);
      const input = valueOf(parseRating(ctx.body, now()));
      const spot = await store.spot(input.spotId);
      const lookup = await conditions.at(ctx.sub, await store.location(spot.locationId), input.at);
      const at = now().toISOString();
      const id = randomUUID();
      const rating: Rating = {
        id,
        locationId: spot.locationId,
        ...input,
        lookedUp: lookup.conditions,
        createdAt: at,
        updatedAt: at,
      };
      const latest = await storeAfterLookup(ctx, spot.id);
      await latest.addRating(rating);
      await keepDay(latest, rating, lookup.day);
      return { status: 201, body: rating };
    }),

    route('PATCH', '/ratings/{id}', async (ctx) => {
      const store = await storeFor(ctx);
      const current = await store.rating(ctx.params.id);
      const input = valueOf(parseRating(mergePatch(current, patchBody(ctx.body), RATING_FIELDS), now()));
      const spot = await store.spot(input.spotId);
      const isSameMoment = spot.locationId === current.locationId && input.at === current.at;
      // A rating saved during an outage has nothing looked up yet, so an edit also gives it another chance.
      const hasLookedUp = Object.keys(current.lookedUp).length > 0;
      const lookup =
        isSameMoment && hasLookedUp
          ? undefined
          : await conditions.at(ctx.sub, await store.location(spot.locationId), input.at);
      const rating: Rating = {
        id: current.id,
        locationId: spot.locationId,
        ...input,
        lookedUp: lookup?.conditions ?? current.lookedUp,
        createdAt: current.createdAt,
        updatedAt: now().toISOString(),
      };
      if (lookup) await storeAfterLookup(ctx, spot.id);
      await store.replaceRating(rating);
      if (lookup) await keepDay(store, rating, lookup.day);
      return { status: 200, body: rating };
    }),

    route('DELETE', '/ratings/{id}', async (ctx) => {
      const store = await storeFor(ctx);
      await store.removeRatings([await store.rating(ctx.params.id)]);
      return { status: 204 };
    }),

    route('GET', '/ratings/{id}/day', async (ctx) => {
      const store = await storeFor(ctx);
      const own = await store.ratingIfAny(ctx.params.id);
      const { rating, day: kept } = own ? { rating: own, day: await store.ratingDay(own) } : await store.crewRating(ctx.params.id);
      if (kept) return { status: 200, body: kept };
      // Saved during an outage, or before days were kept.
      const { day } = await conditions.at(ctx.sub, await store.location(rating.locationId), rating.at);
      if (own) await keepDay(store, own, day);
      return { status: 200, body: day };
    }),

    route('GET', '/conditions', async (ctx) => {
      const at = valueOf(parseIsoTime(ctx.query.at));
      const location = await (await storeFor(ctx)).location(ctx.query.locationId);
      return { status: 200, body: await conditions.at(ctx.sub, location, at) };
    }),
  ];
}
