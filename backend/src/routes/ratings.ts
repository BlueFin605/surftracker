/**
 * Ratings and the conditions that fill them in.
 *   GET    /ratings?locationId=       {ratings: [...]} newest first; every rating when locationId is left out
 *   POST   /ratings                   {spotId, at, sizeFit, quality, note?, corrections?, surflineRating?, swellmapRating?} -> 201 rating
 *   PATCH  /ratings/{id}              any of those; null clears an optional field, corrections are replaced as a whole
 *   DELETE /ratings/{id}              204
 *   GET    /conditions?locationId=&at= {status, conditions}
 * `lookedUp` is always the server's own lookup: a value sent by the browser is ignored. A failed lookup leaves it
 * empty and never stops a rating from being saved.
 */
import { randomUUID } from 'node:crypto';
import { RATING_FIELDS, mergePatch, parseIsoTime, parseRating, type Rating } from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { patchBody, route, valueOf, type RequestCtx, type Route } from '../router';
import { createStore } from '../store';

export const newestFirst = (a: Rating, b: Rating): number => b.at.localeCompare(a.at) || b.createdAt.localeCompare(a.createdAt);

export function ratingRoutes({ db, now, conditions }: ApiDeps): Route[] {
  const storeFor = ({ sub }: RequestCtx) => createStore(db(), sub);

  return [
    route('GET', '/ratings', async (ctx) => {
      const { locationId } = ctx.query;
      const ratings = await storeFor(ctx).ratings();
      const wanted = locationId === undefined ? ratings : ratings.filter((r) => r.locationId === locationId);
      return { status: 200, body: { ratings: wanted.sort(newestFirst) } };
    }),

    route('POST', '/ratings', async (ctx) => {
      const store = storeFor(ctx);
      const input = valueOf(parseRating(ctx.body, now()));
      const spot = await store.spot(input.spotId);
      const lookup = await conditions.at(ctx.sub, await store.location(spot.locationId), input.at);
      const at = now().toISOString();
      const rating: Rating = {
        id: randomUUID(),
        locationId: spot.locationId,
        ...input,
        lookedUp: lookup.conditions,
        createdAt: at,
        updatedAt: at,
      };
      await store.addRating(rating);
      return { status: 201, body: rating };
    }),

    route('PATCH', '/ratings/{id}', async (ctx) => {
      const store = storeFor(ctx);
      const current = await store.rating(ctx.params.id);
      const input = valueOf(parseRating(mergePatch(current, patchBody(ctx.body), RATING_FIELDS), now()));
      const spot = await store.spot(input.spotId);
      const isSameMoment = spot.locationId === current.locationId && input.at === current.at;
      // A rating saved during an outage has nothing looked up yet, so an edit also gives it another chance.
      const hasLookedUp = Object.keys(current.lookedUp).length > 0;
      const lookUp = async () => (await conditions.at(ctx.sub, await store.location(spot.locationId), input.at)).conditions;
      const lookedUp = isSameMoment && hasLookedUp ? current.lookedUp : await lookUp();
      const rating: Rating = {
        id: current.id,
        locationId: spot.locationId,
        ...input,
        lookedUp,
        createdAt: current.createdAt,
        updatedAt: now().toISOString(),
      };
      await store.replaceRating(rating);
      return { status: 200, body: rating };
    }),

    route('DELETE', '/ratings/{id}', async (ctx) => {
      const store = storeFor(ctx);
      await store.removeRatings([await store.rating(ctx.params.id)]);
      return { status: 204 };
    }),

    route('GET', '/conditions', async (ctx) => {
      const at = valueOf(parseIsoTime(ctx.query.at));
      const location = await storeFor(ctx).location(ctx.query.locationId);
      return { status: 200, body: await conditions.at(ctx.sub, location, at) };
    }),
  ];
}
