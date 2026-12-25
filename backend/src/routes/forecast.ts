/**
 * Checking a location, and the best places for a date.
 *   GET /locations/{id}/check?at=   conditions and past ratings for each spot of a location
 *   GET /best?date=                 the person's spots, best first, for a date in each spot's own time zone
 * Spots are looked up side by side, so the reply takes as long as the slowest spot, not the sum (NFR4).
 */
import {
  effectiveConditions,
  isSimilar,
  parseDate,
  parseIsoTime,
  rankEntries,
  scoreSpot,
  type BestEntry,
  type BestPlaces,
  type Conditions,
  type LocationCheck,
  type Rating,
  type SpotCheck,
} from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { route, valueOf, type Route } from '../router';
import { byCreated, createStore } from '../store';
import { newestFirst } from './ratings';

/** FR6.2: ratings from similar conditions first, then newest first. */
function withSimilarFirst(ratings: readonly Rating[], conditions: Conditions): SpotCheck['ratings'] {
  return [...ratings]
    .sort(newestFirst)
    .map((r) => ({ ...r, similar: isSimilar(conditions, effectiveConditions(r.lookedUp, r.corrections)) }))
    .sort((a, b) => Number(b.similar) - Number(a.similar));
}

export function forecastRoutes({ db, conditions }: ApiDeps): Route[] {
  return [
    route('GET', '/locations/{id}/check', async ({ sub, params, query }) => {
      const at = valueOf(parseIsoTime(query.at));
      const store = createStore(db(), sub);
      const [location, allSpots, ratings] = await Promise.all([store.location(params.id), store.spots(), store.ratings()]);
      const spots = await Promise.all(
        allSpots
          .filter((spot) => spot.locationId === location.id)
          .sort(byCreated)
          .map(async (spot): Promise<SpotCheck> => {
            const result = await conditions.at(sub, spot, at);
            const own = ratings.filter((r) => r.spotId === spot.id);
            return { spot, ...result, ratings: withSimilarFirst(own, result.conditions) };
          }),
      );
      const body: LocationCheck = { location, at, spots };
      return { status: 200, body };
    }),

    route('GET', '/best', async ({ sub, query }) => {
      const date = valueOf(parseDate(query.date));
      const store = createStore(db(), sub);
      const [locations, spots, ratings] = await Promise.all([store.locations(), store.spots(), store.ratings()]);
      const locationNames = new Map(locations.map((l) => [l.id, l.name]));
      const entries = await Promise.all(
        spots.map(async (spot): Promise<BestEntry> => {
          const { status, hours } = await conditions.day(sub, spot, date);
          const own = ratings.filter((r) => r.spotId === spot.id);
          return {
            spotId: spot.id,
            spotName: spot.name,
            locationId: spot.locationId,
            locationName: locationNames.get(spot.locationId) ?? '',
            status,
            ...scoreSpot(hours, own, spot.facingDeg),
          };
        }),
      );
      const body: BestPlaces = { date, entries: rankEntries(entries) };
      return { status: 200, body };
    }),
  ];
}
