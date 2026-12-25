import { angleBetween, effectiveConditions } from './conditions';
import { forecastScore } from './forecast-score';
import { sizeMiss } from './size';
import type { BestEntry, Conditions, HourConditions, Profile, Rating, ScoreSource, SpotScore } from './types';

/** How close two sets of conditions must be to count as similar (FR7.2). Starting values, to adjust against real trips. */
export const SIMILAR = { swellHeightM: 0.5, directionDeg: 45, swellPeriodS: 3 } as const;

/** Daylight hours scored for the best time of day, both ends included. */
export const FIRST_DAYLIGHT_HOUR = 6;
export const LAST_DAYLIGHT_HOUR = 20;

/** The parts of a rating the scores need. */
export type RatedConditions = Pick<Rating, 'sizeFit' | 'quality' | 'lookedUp' | 'corrections'>;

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

/** Further from perfect than any size score can be. */
const UNKNOWN_MISS = 10;

const average = (values: number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

export interface HistoryScore {
  score: number;
  sizeMiss?: number;
  ratingCount: number;
}

/** FR7.3: average quality (and distance from the perfect size, for ties) of the ratings made in similar conditions; undefined when there are none. */
export function historyScore(conditions: Conditions, ratings: readonly RatedConditions[]): HistoryScore | undefined {
  const similar = ratings.filter((r) => isSimilar(conditions, effectiveConditions(r.lookedUp, r.corrections)));
  if (similar.length === 0) return undefined;
  const misses = similar.flatMap((r) => (r.sizeFit === undefined ? [] : [sizeMiss(r.sizeFit)]));
  return {
    score: average(similar.map((r) => r.quality)),
    ...(misses.length > 0 ? { sizeMiss: average(misses) } : {}),
    ratingCount: similar.length,
  };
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

type Ordered = Pick<SpotScore, 'score' | 'sizeMiss'>;
/** Highest first. On a tie, closest to the perfect size first, and an unknown size last. */
const byScore = (a: Ordered, b: Ordered): number =>
  (b.score ?? 0) - (a.score ?? 0) || (a.sizeMiss ?? UNKNOWN_MISS) - (b.sizeMiss ?? UNKNOWN_MISS);

/**
 * Best daylight hour for one spot. When any daylight hour has similar past ratings the spot is scored from ratings
 * alone, so a general forecast score never outranks what the person actually thought of the spot.
 */
export function scoreSpot(hours: readonly HourConditions[], ratings: readonly RatedConditions[], profile: Profile, facingDeg?: number): SpotScore {
  const daylight = hours.filter((h) => h.localHour >= FIRST_DAYLIGHT_HOUR && h.localHour <= LAST_DAYLIGHT_HOUR);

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

/** Best to worst; ties by the size closest to perfect, then name. Spots with no score come last. */
export function rankEntries<E extends SpotScore & Pick<BestEntry, 'spotName'>>(entries: readonly E[]): E[] {
  return [...entries].sort(
    (a, b) => Number(a.source === 'none') - Number(b.source === 'none') || byScore(a, b) || a.spotName.localeCompare(b.spotName),
  );
}

/** FR7.5: where a score came from, in words. */
export function sourceLabel({ source, ratingCount }: Pick<SpotScore, 'source' | 'ratingCount'>): string {
  if (source === 'ratings') return `from your ratings (${ratingCount})`;
  return source === 'forecast' ? 'from the forecast' : 'no forecast';
}
