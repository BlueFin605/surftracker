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
import { parseDate } from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { openStore } from '../crew';
import { route, valueOf, type Route } from '../router';
import { bestPlaces, locationForecast } from '../views';

export function forecastRoutes({ db, conditions, now }: ApiDeps): Route[] {
  return [
    route('GET', '/locations/{id}/forecast', async ({ sub, params, query }) => {
      const from = valueOf(parseDate(query.from, 'from'));
      const store = await openStore(db(), sub);
      return { status: 200, body: await locationForecast(store, conditions, sub, params.id, from) };
    }),

    route('GET', '/best', async ({ sub, query }) => {
      const date = valueOf(parseDate(query.date));
      const store = await openStore(db(), sub);
      return { status: 200, body: await bestPlaces(store, conditions, sub, date, now) };
    }),
  ];
}
