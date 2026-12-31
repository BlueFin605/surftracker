import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROFILE,
  forecastScore,
  historyScore,
  isSimilar,
  groupByPlace, rankEntries,
  scoreHour,
  scoreSpot,
  similarFirst,
  sourceLabel,
  type BestEntry,
  type Conditions,
  type HourConditions,
} from '../src/index';

const base: Conditions = { swellHeightM: 1.5, swellDirectionDeg: 350, swellPeriodS: 9, windDirectionDeg: 200, windSpeedKmh: 8, tideStage: 'mid' };
/** A past surf that was worth the trip this much, out of 5. */
const past = (worthTrip: number, lookedUp: Conditions = base, corrections: Conditions = {}) => ({ worthTrip, lookedUp, corrections });
const hour = (localHour: number, conditions: Conditions): HourConditions => ({
  at: `2026-12-27T${String(localHour).padStart(2, '0')}:00:00.000Z`,
  localHour,
  conditions,
});

describe('scoreHour', () => {
  it('uses similar ratings, then the forecast, then nothing', () => {
    expect(scoreHour(base, [past(5), past(4)], DEFAULT_PROFILE)).toEqual({ source: 'ratings', score: 4.5 });
    expect(scoreHour(base, [past(5, { swellHeightM: 9 })], DEFAULT_PROFILE)).toEqual({ source: 'forecast', score: forecastScore(base, DEFAULT_PROFILE) });
    expect(scoreHour({}, [past(5)], DEFAULT_PROFILE)).toEqual({ source: 'none' });
  });
});

describe('similarFirst (FR6.2)', () => {
  it('puts ratings from similar conditions first, using corrections, and keeps the order otherwise', () => {
    const ratings = [past(1, { swellHeightM: 9 }), past(2, { swellHeightM: 9 }, { swellHeightM: 1.5 }), past(3)];
    expect(similarFirst(ratings, base).map((r) => [r.worthTrip, r.similar])).toEqual([
      [2, true],
      [3, true],
      [1, false],
    ]);
  });
});

describe('isSimilar (FR7.2)', () => {
  it('accepts values exactly on every limit, across north', () => {
    expect(isSimilar(base, { ...base, swellHeightM: 2, swellDirectionDeg: 35, swellPeriodS: 12, windDirectionDeg: 245 })).toBe(true);
    expect(isSimilar({ swellHeightM: 0.8 }, { swellHeightM: 1.3 })).toBe(true);
  });

  it.each<[string, Conditions]>([
    ['swell height', { swellHeightM: 2.1 }],
    ['swell direction', { swellDirectionDeg: 36 }],
    ['swell period', { swellPeriodS: 12.1 }],
    ['wind direction', { windDirectionDeg: 246 }],
    ['tide stage', { tideStage: 'high' }],
  ])('refuses when only the %s is outside its limit', (_name, change) => {
    expect(isSimilar(base, { ...base, ...change })).toBe(false);
  });

  it('ignores a value missing on either side, but needs swell height on both', () => {
    expect(isSimilar(base, { swellHeightM: 1.5 })).toBe(true);
    expect(isSimilar({ swellHeightM: 1.5 }, base)).toBe(true);
    expect(isSimilar(base, { ...base, swellHeightM: undefined })).toBe(false);
    expect(isSimilar({}, {})).toBe(false);
  });
});

describe('historyScore (FR7.3)', () => {
  it('averages the similar ratings only, using corrected values', () => {
    const ratings = [past(5), past(2), past(1, base, { swellHeightM: 4 })];
    expect(historyScore(base, ratings)).toEqual({ score: 3.5, ratingCount: 2 });
  });

  it('takes only whether it was worth the trip, not how big it was or how it broke', () => {
    const perfect = { size: 5, breaking: 5, worthTrip: 1, lookedUp: base, corrections: {} };
    expect(historyScore(base, [perfect])).toEqual({ score: 1, ratingCount: 1 });
  });

  it('leaves out surfs with no answer, from the count too', () => {
    const unanswered = { size: 5, breaking: 5, lookedUp: base, corrections: {} };
    expect(historyScore(base, [past(4), unanswered])).toEqual({ score: 4, ratingCount: 1 });
    expect(historyScore(base, [unanswered])).toBeUndefined();
  });

  it('is undefined without a similar rating', () => {
    expect(historyScore(base, [past(5, {})])).toBeUndefined();
  });
});

describe('scoreSpot: best hour (FR7.1)', () => {
  it('picks the highest daylight hour, the earliest on a tie, and ignores the night', () => {
    const hours = [hour(5, { swellHeightM: 1.5 }), hour(6, { swellHeightM: 0.5 }), hour(9, { swellHeightM: 1.2 }), hour(15, { swellHeightM: 1.5 }), hour(21, { swellHeightM: 1.5, swellPeriodS: 12 })];
    const found = scoreSpot(hours, [], DEFAULT_PROFILE);
    expect(found).toMatchObject({ source: 'forecast', ratingCount: 0 });
    expect(found.best).toBe(hours[2]);
  });

  it('depends on the swell the person prefers', () => {
    const hours = [hour(8, { swellHeightM: 0.6 }), hour(12, { swellHeightM: 2 })];
    expect(scoreSpot(hours, [], { minSwellM: 0.5, maxSwellM: 1 }).best).toBe(hours[0]);
    expect(scoreSpot(hours, [], { minSwellM: 1.5, maxSwellM: 3 }).best).toBe(hours[1]);
  });

  it('uses the ratings as soon as one hour has a similar one, even when the forecast likes another hour more (FR7.3)', () => {
    const hours = [hour(8, { swellHeightM: 3 }), hour(12, { swellHeightM: 1.4 })];
    const ratings = [past(2, { swellHeightM: 3.1 }), past(1, { swellHeightM: 3.1 })];
    expect(scoreSpot(hours, ratings, DEFAULT_PROFILE)).toEqual({ source: 'ratings', ratingCount: 2, score: 1.5, best: hours[0] });
  });

  it('scores from the forecast when no similar surf says whether it was worth the trip', () => {
    const hours = [hour(12, { swellHeightM: 1.4 })];
    const unanswered = { lookedUp: { swellHeightM: 1.4 }, corrections: {} };
    expect(scoreSpot(hours, [unanswered], DEFAULT_PROFILE)).toEqual(scoreSpot(hours, [], DEFAULT_PROFILE));
  });

  it('takes the earliest of two rated hours that tie', () => {
    const hours = [hour(8, { swellHeightM: 1 }), hour(12, { swellHeightM: 3 })];
    const ratings = [past(4, { swellHeightM: 1 }), past(4, { swellHeightM: 3 })];
    expect(scoreSpot(hours, ratings, DEFAULT_PROFILE).best).toBe(hours[0]);
  });

  it('has no score without any swell height', () => {
    expect(scoreSpot([hour(9, { windSpeedKmh: 5 })], [past(5)], DEFAULT_PROFILE)).toEqual({ source: 'none', ratingCount: 0 });
    expect(scoreSpot([], [], DEFAULT_PROFILE)).toEqual({ source: 'none', ratingCount: 0 });
  });
});

describe('ranked list and labels (FR7.1, FR7.5)', () => {
  const entry = (spotName: string, over: Partial<BestEntry>): BestEntry => ({
    spotId: spotName,
    spotName,
    lat: -36.34,
    lon: 174.79,
    locationId: 'l',
    locationName: 'Omaha',
    status: 'ok',
    source: 'forecast',
    ratingCount: 0,
    ...over,
  });

  it('orders by score, then name, with unscored spots last', () => {
    const list = [
      entry('nothing', { source: 'none', status: 'beyond_forecast' }),
      entry('b-forecast', { score: 4 }),
      entry('a-forecast', { score: 4 }),
      entry('c-rated', { source: 'ratings', score: 4, ratingCount: 1 }),
      entry('best', { score: 4.5 }),
    ];
    expect(rankEntries(list).map((e) => e.spotName)).toEqual(['best', 'a-forecast', 'b-forecast', 'c-rated', 'nothing']);
    expect(list[0]!.spotName).toBe('nothing');
  });

  it('groups ranked spots by place, each place where its best spot was', () => {
    const at = (spotName: string, locationId: string, score?: number): BestEntry =>
      entry(spotName, { locationId, locationName: locationId.toUpperCase(), ...(score === undefined ? { source: 'none' } : { score }) });
    const places = groupByPlace(rankEntries([at('one', 'a', 2), at('two', 'b', 3), at('three', 'a', 4.5), at('four', 'c'), at('five', 'b', 1)]));
    expect(places.map((p) => [p.locationId, p.locationName, p.spots.map((s) => s.spotName)])).toEqual([
      ['a', 'A', ['three', 'one']],
      ['b', 'B', ['two', 'five']],
      ['c', 'C', ['four']],
    ]);
    expect(groupByPlace([])).toEqual([]);
  });

  it('labels where each score came from', () => {
    expect(sourceLabel({ source: 'ratings', ratingCount: 3 })).toBe('from your ratings (3)');
    expect(sourceLabel({ source: 'forecast', ratingCount: 0 })).toBe('from the forecast');
    expect(sourceLabel({ source: 'none', ratingCount: 0 })).toBe('no forecast');
  });
});
