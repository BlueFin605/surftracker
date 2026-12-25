import { angleBetween, effectiveConditions } from './conditions';
import { MAX_SCORE, MIN_SCORE } from './rules';
import type { BestEntry, Conditions, HourConditions, Rating, ScoreSource, SpotScore } from './types';

/** How close two sets of conditions must be to count as similar (FR7.2). Starting values, to adjust against real trips. */
export const SIMILAR = { swellHeightM: 0.5, directionDeg: 45, swellPeriodS: 3 } as const;

/** Daylight hours scored for the best time of day, both ends included. */
export const FIRST_DAYLIGHT_HOUR = 6;
export const LAST_DAYLIGHT_HOUR = 20;

/** The parts of a rating the scores need. */
export type RatedConditions = Pick<Rating, 'size' | 'quality' | 'lookedUp' | 'corrections'>;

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
  sizeScore: number;
  ratingCount: number;
}

/** FR7.3: average quality (and size, for ties) of the ratings made in similar conditions; undefined when there are none. */
export function historyScore(conditions: Conditions, ratings: readonly RatedConditions[]): HistoryScore | undefined {
  const similar = ratings.filter((r) => isSimilar(conditions, effectiveConditions(r.lookedUp, r.corrections)));
  if (similar.length === 0) return undefined;
  return { score: average(similar.map((r) => r.quality)), sizeScore: average(similar.map((r) => r.size)), ratingCount: similar.length };
}

function heightScore(swellHeightM: number): number {
  if (swellHeightM < 0.3) return 1;
  if (swellHeightM < 0.6) return 2;
  if (swellHeightM < 1) return 3;
  return swellHeightM <= 2 ? 4 : 3;
}

function periodAdjustment(swellPeriodS: number | undefined): number {
  if (swellPeriodS === undefined) return 0;
  if (swellPeriodS >= 10) return 0.5;
  return swellPeriodS < 6 ? -0.5 : 0;
}

/** Wind directions say where the wind comes from, so wind from the way the beach faces is blowing off the sea. */
function windAdjustment({ windSpeedKmh, windDirectionDeg }: Conditions, facingDeg: number | undefined): number {
  if (windSpeedKmh === undefined) return 0;
  const strong = windSpeedKmh > 25 ? -1 : 0;
  if (facingDeg === undefined || windDirectionDeg === undefined || windSpeedKmh < 10) return strong;
  const fromSea = angleBetween(windDirectionDeg, facingDeg);
  if (fromSea === 90) return strong;
  return strong + (fromSea > 90 ? 0.5 : -0.5);
}

/** FR7.4: general score from swell and wind, 1 to 5. Undefined without a swell height. A starting guess, not surf science. */
export function forecastScore(conditions: Conditions, facingDeg?: number): number | undefined {
  if (conditions.swellHeightM === undefined) return undefined;
  const score = heightScore(conditions.swellHeightM) + periodAdjustment(conditions.swellPeriodS) + windAdjustment(conditions, facingDeg);
  return Math.min(MAX_SCORE, Math.max(MIN_SCORE, score));
}

export interface HourScore {
  source: ScoreSource;
  score?: number;
}

/** Score for one hour at a spot: from similar past ratings when there are any, otherwise from the forecast. */
export function scoreHour(conditions: Conditions, ratings: readonly RatedConditions[], facingDeg?: number): HourScore {
  const history = historyScore(conditions, ratings);
  if (history) return { source: 'ratings', score: history.score };
  const score = forecastScore(conditions, facingDeg);
  return score === undefined ? { source: 'none' } : { source: 'forecast', score };
}

/** FR6.2: marks ratings made in similar conditions and puts them first. The order is otherwise kept. */
export function similarFirst<R extends RatedConditions>(ratings: readonly R[], conditions: Conditions): (R & { similar: boolean })[] {
  return ratings
    .map((r) => ({ ...r, similar: isSimilar(conditions, effectiveConditions(r.lookedUp, r.corrections)) }))
    .sort((a, b) => Number(b.similar) - Number(a.similar));
}

const byScore = (a: { score?: number; sizeScore?: number }, b: { score?: number; sizeScore?: number }): number =>
  (b.score ?? 0) - (a.score ?? 0) || (b.sizeScore ?? 0) - (a.sizeScore ?? 0);

/**
 * Best daylight hour for one spot. When any daylight hour has similar past ratings the spot is scored from ratings
 * alone, so a general forecast score never outranks what the person actually thought of the spot.
 */
export function scoreSpot(hours: readonly HourConditions[], ratings: readonly RatedConditions[], facingDeg?: number): SpotScore {
  const daylight = hours.filter((h) => h.localHour >= FIRST_DAYLIGHT_HOUR && h.localHour <= LAST_DAYLIGHT_HOUR);

  const rated = daylight.flatMap((best) => {
    const history = historyScore(best.conditions, ratings);
    return history ? [{ source: 'ratings' as const, ...history, best }] : [];
  });
  // Sorting is stable, so the earliest hour wins a tie.
  if (rated.length > 0) return rated.sort(byScore)[0]!;

  const forecast = daylight.flatMap((best) => {
    const score = forecastScore(best.conditions, facingDeg);
    return score === undefined ? [] : [{ source: 'forecast' as const, ratingCount: 0, score, best }];
  });
  return forecast.sort(byScore)[0] ?? { source: 'none', ratingCount: 0 };
}

/** Best to worst; ties by average size score, then name. Spots with no score come last. */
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
