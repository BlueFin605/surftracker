/**
 * The forecast for a location, and the best places for a date.
 *   GET /locations/{id}/forecast?from=   seven days of hourly conditions from a date, and each spot with its ratings
 *                                        and, apart from them, the rest of the crew's
 *   GET /best?date=                      the person's or crew's spots, best first, for a date in each location's own time zone,
 *                                        without the hours of today that have passed
 * Scores use only the person's own ratings: what size is right differs between people.
 * Both say which preferred swell the scores are for: the best places are scored here, a forecast by whoever shows it.
 * Conditions belong to a location and its spots share them. All the locations are looked up together, in one swell and
 * one wind request, so 20 take about as long as one (NFR4).
 */
import { hoursToCome, newestFirst, parseDate, rankEntries, scoreSpot, type BestEntry, type BestPlaces, type LocationForecast } from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { openStore } from '../crew';
import { route, valueOf, type Route } from '../router';
import { byCreated } from '../store';

const FORECAST_DAYS = 7;

export function forecastRoutes({ db, conditions, now }: ApiDeps): Route[] {
  return [
    route('GET', '/locations/{id}/forecast', async ({ sub, params, query }) => {
      const from = valueOf(parseDate(query.from, 'from'));
      const store = await openStore(db(), sub);
      const [location, allSpots, ratings, crewRatings, profile] = await Promise.all([
        store.location(params.id),
        store.spots(),
        store.ratings(),
        store.crewRatings(),
        store.profile(),
      ]);
      const days = await conditions.days(sub, location, from, FORECAST_DAYS);
      ratings.sort(newestFirst);
      crewRatings.sort(newestFirst);
      const spots = allSpots
        .filter((spot) => spot.locationId === location.id)
        .sort(byCreated)
        .map((spot) => ({
          ...spot,
          ratings: ratings.filter((r) => r.spotId === spot.id),
          crewRatings: crewRatings.filter((r) => r.spotId === spot.id),
        }));
      const body: LocationForecast = { location, days, spots, profile };
      return { status: 200, body };
    }),

    route('GET', '/best', async ({ sub, query }) => {
      const date = valueOf(parseDate(query.date));
      const store = await openStore(db(), sub);
      const [locations, spots, ratings, profile] = await Promise.all([store.locations(), store.spots(), store.ratings(), store.profile()]);
      const withSpots = locations.filter((l) => spots.some((spot) => spot.locationId === l.id));
      const results = await conditions.dayEach(sub, withSpots, date);
      const asked = now();
      const entries = results.flatMap(({ place: location, status, hours }) => {
        const toCome = hoursToCome(hours, asked);
        return spots
          .filter((spot) => spot.locationId === location.id)
          .map((spot): BestEntry => {
            const own = ratings.filter((r) => r.spotId === spot.id);
            return {
              spotId: spot.id,
              spotName: spot.name,
              lat: spot.lat,
              lon: spot.lon,
              locationId: location.id,
              locationName: location.name,
              status,
              ...(toCome.daylightOver && { daylightOver: true }),
              ...scoreSpot(toCome.hours, own, profile, spot.facingDeg),
            };
          });
      });
      const body: BestPlaces = { date, entries: rankEntries(entries), profile };
      return { status: 200, body };
    }),
  ];
}
