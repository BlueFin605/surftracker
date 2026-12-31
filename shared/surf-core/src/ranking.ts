import { angleBetween, effectiveConditions } from './conditions';
import { forecastScore } from './forecast-score';
import type { BestEntry, BestPlace, Conditions, HourConditions, Profile, Rating, ScoreSource, SpotScore } from './types';

/** How close two sets of conditions must be to count as similar (FR7.2). Starting values, to adjust against real trips. */
export const SIMILAR = { swellHeightM: 0.5, directionDeg: 45, swellPeriodS: 3 } as const;

/** Daylight hours scored for the best time of day, both ends included. */
export const FIRST_DAYLIGHT_HOUR = 6;
export const LAST_DAYLIGHT_HOUR = 20;

/** The parts of a rating the scores need. */
export type RatedConditions = Pick<Rating, 'worthTrip' | 'lookedUp' | 'corrections'>;

/** Absorbs floating-point error, so 0.8 m and 1.3 m are 0.5 m apart. */
const EPSILON = 1e-9;

const bothKnown = (a: number | undefined, b: number | undefined): [number, number] | undefined =>
  a === undefined || b === undefined ? undefined : [a, b];

function within(a: number | undefined, b: number | undefined, limit: number): boolean {
  const pair = bothKnown(a, b);
  return !pair || Math.abs(pair[0] - pair[1]) <= limit + EPSILON;
}

function directionWithin(a: number | undefined, b: number | undefined): boolean {
  const pair = bothKnown(a, b);
  return !pair || angleBetween(pair[0], pair[1]) <= SIMILAR.directionDeg + EPSILON;
}

/** FR7.2. A value missing on either side is ignored, except swell height, which both sides must have. */
export function isSimilar(a: Conditions, b: Conditions): boolean {
  if (a.swellHeightM === undefined || b.swellHeightM === undefined) return false;
  return (
    within(a.swellHeightM, b.swellHeightM, SIMILAR.swellHeightM) &&
    within(a.swellPeriodS, b.swellPeriodS, SIMILAR.swellPeriodS) &&
    directionWithin(a.swellDirectionDeg, b.swellDirectionDeg) &&
    directionWithin(a.windDirectionDeg, b.windDirectionDeg) &&
    (a.tideStage === undefined || b.tideStage === undefined || a.tideStage === b.tideStage)
  );
}

const average = (values: number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

export interface HistoryScore {
  score: number;
  ratingCount: number;
}

/**
 * FR7.3: how much the surfs in similar conditions were worth the trip, on average. Surfs without that
 * answer are left out, from the count too; undefined when none are left.
 */
export function historyScore(conditions: Conditions, ratings: readonly RatedConditions[]): HistoryScore | undefined {
  const worth = ratings.flatMap(({ worthTrip, lookedUp, corrections }) =>
    worthTrip !== undefined && isSimilar(conditions, effectiveConditions(lookedUp, corrections)) ? [worthTrip] : [],
  );
  if (worth.length === 0) return undefined;
  return { score: average(worth), ratingCount: worth.length };
}

export interface HourScore {
  source: ScoreSource;
  score?: number;
}

/** Score for one hour at a spot: from similar past ratings when there are any, otherwise from the forecast. */
export function scoreHour(conditions: Conditions, ratings: readonly RatedConditions[], profile: Profile, facingDeg?: number): HourScore {
  const history = historyScore(conditions, ratings);
  if (history) return { source: 'ratings', score: history.score };
  const score = forecastScore(conditions, profile, facingDeg);
  return score === undefined ? { source: 'none' } : { source: 'forecast', score };
}

/** FR6.2: marks ratings made in similar conditions and puts them first. The order is otherwise kept. */
export function similarFirst<R extends RatedConditions>(ratings: readonly R[], conditions: Conditions): (R & { similar: boolean })[] {
  return ratings
    .map((r) => ({ ...r, similar: isSimilar(conditions, effectiveConditions(r.lookedUp, r.corrections)) }))
    .sort((a, b) => Number(b.similar) - Number(a.similar));
}

const HOUR_MS = 3_600_000;
const isDaylight = ({ localHour }: HourConditions): boolean => localHour >= FIRST_DAYLIGHT_HOUR && localHour <= LAST_DAYLIGHT_HOUR;

/** The hours of a day that can still be surfed: today without the hours that are over, and any other day whole. */
export function hoursToCome(hours: readonly HourConditions[], now: Date): { hours: readonly HourConditions[]; daylightOver: boolean } {
  const isOver = ({ at }: HourConditions): boolean => Date.parse(at) + HOUR_MS <= now.getTime();
  const [first] = hours;
  const isToday = first !== undefined && Date.parse(first.at) <= now.getTime() && !hours.every(isOver);
  if (!isToday) return { hours, daylightOver: false };
  const left = hours.filter((h) => !isOver(h));
  return { hours: left, daylightOver: !left.some(isDaylight) };
}

const byScore = (a: Pick<SpotScore, 'score'>, b: Pick<SpotScore, 'score'>): number => (b.score ?? 0) - (a.score ?? 0);

/**
 * Best daylight hour for one spot. When any daylight hour has similar past ratings the spot is scored from ratings
 * alone, so a general forecast score never outranks what the person actually thought of the spot.
 */
export function scoreSpot(hours: readonly HourConditions[], ratings: readonly RatedConditions[], profile: Profile, facingDeg?: number): SpotScore {
  const daylight = hours.filter(isDaylight);

  const rated = daylight.flatMap((best) => {
    const history = historyScore(best.conditions, ratings);
    return history ? [{ source: 'ratings' as const, ...history, best }] : [];
  });
  // Sorting is stable, so the earliest hour wins a tie.
  if (rated.length > 0) return rated.sort(byScore)[0]!;

  const forecast = daylight.flatMap((best) => {
    const score = forecastScore(best.conditions, profile, facingDeg);
    return score === undefined ? [] : [{ source: 'forecast' as const, ratingCount: 0, score, best }];
  });
  return forecast.sort(byScore)[0] ?? { source: 'none', ratingCount: 0 };
}

/** Best to worst; ties by name. Spots with no score come last. */
export function rankEntries<E extends SpotScore & Pick<BestEntry, 'spotName'>>(entries: readonly E[]): E[] {
  return [...entries].sort(
    (a, b) => Number(a.source === 'none') - Number(b.source === 'none') || byScore(a, b) || a.spotName.localeCompare(b.spotName),
  );
}

/** Ranked spots by place. A place ranks where its best spot does, since one good spot is reason enough to go. */
export function groupByPlace(ranked: readonly BestEntry[]): BestPlace[] {
  const places = new Map<string, BestPlace>();
  for (const spot of ranked) {
    const place = places.get(spot.locationId);
    if (place) place.spots.push(spot);
    else places.set(spot.locationId, { locationId: spot.locationId, locationName: spot.locationName, spots: [spot] });
  }
  return [...places.values()];
}

/** FR7.5: where a score came from, in words. */
export function sourceLabel({ source, ratingCount }: Pick<SpotScore, 'source' | 'ratingCount'>): string {
  if (source === 'ratings') return `from your ratings (${ratingCount})`;
  return source === 'forecast' ? 'from the forecast' : 'no forecast';
}

/** The order of a list of surfs. */
export const newestFirst = (a: Pick<Rating, 'at' | 'createdAt'>, b: Pick<Rating, 'at' | 'createdAt'>): number =>
  b.at.localeCompare(a.at) || b.createdAt.localeCompare(a.createdAt);
