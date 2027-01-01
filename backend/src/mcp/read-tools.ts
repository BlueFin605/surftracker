/** The tools that only read. */
import { newestFirst, parseDate, scoreSpot, type CrewRating, type HourConditions, type Rating, type SpotScore } from '@surftracker/surf-core';
import type { ReadStore } from '../crew';
import { valueOf } from '../router';
import { bestPlaces, listPlaces, locationForecast, surfLog } from '../views';
import { leftOut, page, placeReply, ratingReplies, written } from './replies';
import type { Session } from './user-scope';

interface Paging {
  cursor?: string | undefined;
  limit?: number | undefined;
}

export async function places(store: ReadStore, args: Paging) {
  const { items, ...next } = page((await listPlaces(store)).map(placeReply), (p) => p.locationId, args);
  return { places: items, ...next, ...leftOut(store) };
}

export async function ratings(store: ReadStore, { locationId, ...args }: Paging & { locationId?: string | undefined }) {
  // Someone else's place is not found, like one that does not exist.
  if (locationId !== undefined) await store.location(locationId);
  const [log, known] = await Promise.all([surfLog(store, locationId), listPlaces(store)]);
  const one = ratingReplies(known);
  const all: { rating: Rating; by?: CrewRating['by'] }[] = [...log.ratings.map((rating) => ({ rating })), ...log.crewRatings.map(({ by, ...rating }) => ({ rating, by }))];
  // The web app's order, then the id, so it is the same every time.
  all.sort((a, b) => newestFirst(a.rating, b.rating) || a.rating.id.localeCompare(b.rating.id));
  const newest = all.map(({ rating, by }) => one(rating, by));
  const { items, ...next } = page(newest, (r) => r.ratingId, args);
  return { ratings: items, ...next, ...leftOut(store) };
}

/** Hours of a day whose conditions are sent: the ones the web app shows in its week. */
const SHOWN_HOURS = [6, 9, 12, 15, 18];

const clock = (localHour: number): string => `${String(localHour).padStart(2, '0')}:00`;
const hourReply = ({ at, localHour, conditions }: HourConditions) => ({ localTime: clock(localHour), at, ...conditions });
/** To one decimal, as the web app shows it. */
const scoreReply = ({ source, score, ratingCount }: SpotScore) => ({
  score: score === undefined ? undefined : Number(score.toFixed(1)),
  scoredFrom: source,
  similarSurfs: source === 'ratings' ? ratingCount : undefined,
});

export async function findBestSpots(session: Session, { date, ...args }: Paging & { date: string }) {
  const day = valueOf(parseDate(date));
  const store = await session.store();
  const best = await bestPlaces(store, session.conditions, session.sub, day, session.now);
  const ranked = best.entries.map((entry) => ({
    locationId: entry.locationId,
    location: written(entry.locationName),
    spotId: entry.spotId,
    spot: written(entry.spotName),
    forecast: entry.status,
    daylightOver: entry.daylightOver,
    ...scoreReply(entry),
    best: entry.best && hourReply(entry.best),
  }));
  const { items, ...next } = page(ranked, (entry) => entry.spotId, args);
  return { date: best.date, preferredSwell: best.profile, spots: items, ...next, ...leftOut(store) };
}

export async function getForecast(session: Session, { locationId, from, ...args }: Paging & { locationId: string; from: string }) {
  const first = valueOf(parseDate(from, 'from'));
  const store = await session.store();
  const { location, days, spots, profile } = await locationForecast(store, session.conditions, session.sub, locationId, first);
  const scored = spots.map((spot) => ({
    spotId: spot.id,
    spot: written(spot.name),
    days: days.map(({ date, hours }) => {
      const score = scoreSpot(hours, spot.ratings, profile, spot.facingDeg);
      return { date, ...scoreReply(score), bestTime: score.best && clock(score.best.localHour) };
    }),
  }));
  const { items, ...next } = page(scored, (spot) => spot.spotId, args);
  return {
    locationId: location.id,
    location: written(location.name),
    preferredSwell: profile,
    days: days.map(({ date, status, hours }) => ({ date, forecast: status, hours: hours.filter((h) => SHOWN_HOURS.includes(h.localHour)).map(hourReply) })),
    spots: items,
    ...next,
    ...leftOut(store),
  };
}
