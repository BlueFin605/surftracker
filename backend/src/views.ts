/**
 * What a person is shown, put together from a store. The web API's routes and the MCP server's tools both use these, so
 * the two never disagree. Nothing here writes: a `ReadStore` is enough.
 */
import {
  hoursToCome,
  newestFirst,
  rankEntries,
  scoreSpot,
  type BestEntry,
  type BestPlaces,
  type Location,
  type LocationForecast,
  type LocationWithSpots,
  type Rating,
  type SurfLog,
} from '@surftracker/surf-core';
import type { ConditionsLookup } from './conditions/lookup';
import type { Places } from './crew-places';
import type { ReadStore } from './crew';
import { byCreated } from './store';

const FORECAST_DAYS = 7;

/** Each location with its spots, oldest first. */
export function withSpots({ locations, spots }: Places): LocationWithSpots[] {
  const inOrder = [...spots].sort(byCreated);
  return [...locations].sort(byCreated).map((l) => ({ ...l, spots: inOrder.filter((s) => s.locationId === l.id) }));
}

export async function listPlaces(store: Pick<ReadStore, 'locations' | 'spots'>): Promise<LocationWithSpots[]> {
  const [locations, spots] = await Promise.all([store.locations(), store.spots()]);
  return withSpots({ locations, spots });
}

/** The person's ratings and, apart from them, the rest of the crew's, newest first; every one when no location is given. */
export async function surfLog(store: Pick<ReadStore, 'ratings' | 'crewRatings'>, locationId?: string): Promise<SurfLog> {
  const [ratings, crewRatings] = await Promise.all([store.ratings(), store.crewRatings()]);
  const wanted = <R extends Rating>(all: R[]): R[] => all.filter((r) => locationId === undefined || r.locationId === locationId).sort(newestFirst);
  return { ratings: wanted(ratings), crewRatings: wanted(crewRatings) };
}

/** Seven days of hourly conditions from a date, and each spot with its ratings and, apart from them, the rest of the crew's. */
export async function locationForecast(
  store: Pick<ReadStore, 'location' | 'spots' | 'ratings' | 'crewRatings' | 'profile'>,
  conditions: ConditionsLookup,
  sub: string,
  locationId: string | undefined,
  from: string,
): Promise<LocationForecast> {
  const [location, allSpots, log, profile] = await Promise.all([store.location(locationId), store.spots(), surfLog(store), store.profile()]);
  const days = await conditions.days(sub, location, from, FORECAST_DAYS);
  const spots = allSpots
    .filter((spot) => spot.locationId === location.id)
    .sort(byCreated)
    .map((spot) => ({
      ...spot,
      ratings: log.ratings.filter((r) => r.spotId === spot.id),
      crewRatings: log.crewRatings.filter((r) => r.spotId === spot.id),
    }));
  return { location, days, spots, profile };
}

/** The spots, best first, for a date in each location's own time zone, without the hours before `asked`. */
export async function bestPlaces(
  store: Pick<ReadStore, 'locations' | 'spots' | 'ratings' | 'profile'>,
  conditions: ConditionsLookup,
  sub: string,
  date: string,
  asked: () => Date,
): Promise<BestPlaces> {
  const [locations, spots, ratings, profile] = await Promise.all([store.locations(), store.spots(), store.ratings(), store.profile()]);
  const withASpot: Location[] = locations.filter((l) => spots.some((spot) => spot.locationId === l.id));
  const results = await conditions.dayEach(sub, withASpot, date);
  const now = asked();
  const entries = results.flatMap(({ place: location, status, hours }) => {
    const toCome = hoursToCome(hours, now);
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
  return { date, entries: rankEntries(entries), profile };
}
