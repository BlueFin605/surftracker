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
import { parseIsoTime } from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { changeRating, keepDay, logSurf, type Changing } from '../changes';
import { openStore } from '../crew';
import { route, valueOf, type RequestCtx, type Route } from '../router';
import { surfLog } from '../views';

export function ratingRoutes({ db, now, conditions }: ApiDeps): Route[] {
  const storeFor = ({ sub }: RequestCtx) => openStore(db(), sub);
  const changing = (ctx: RequestCtx): Changing => ({ sub: ctx.sub, open: () => storeFor(ctx), conditions, now });

  return [
    route('GET', '/ratings', async (ctx) => {
      return { status: 200, body: await surfLog(await storeFor(ctx), ctx.query.locationId) };
    }),

    route('POST', '/ratings', async (ctx) => ({ status: 201, body: await logSurf(changing(ctx), ctx.body) })),

    route('PATCH', '/ratings/{id}', async (ctx) => ({ status: 200, body: await changeRating(changing(ctx), ctx.params.id, ctx.body) })),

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
