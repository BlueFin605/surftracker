import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROFILE,
  forecastScore,
  historyScore,
  isSimilar,
  rankEntries,
  scoreHour,
  scoreSpot,
  similarFirst,
  sourceLabel,
  type BestEntry,
  type Conditions,
  type HourConditions,
} from '../src/index';

const base: Conditions = { swellHeightM: 1.5, swellDirectionDeg: 350, swellPeriodS: 9, windDirectionDeg: 200, windSpeedKmh: 8, tideStage: 'mid' };
const past = (quality: number, sizeFit: number | undefined, lookedUp: Conditions = base, corrections: Conditions = {}) => ({ quality, sizeFit, lookedUp, corrections });
const hour = (localHour: number, conditions: Conditions): HourConditions => ({
  at: `2026-12-27T${String(localHour).padStart(2, '0')}:00:00.000Z`,
  localHour,
  conditions,
});

describe('scoreHour', () => {
  it('uses similar ratings, then the forecast, then nothing', () => {
    expect(scoreHour(base, [past(5, 2), past(4, 2)], DEFAULT_PROFILE)).toEqual({ source: 'ratings', score: 4.5 });
    expect(scoreHour(base, [past(5, 2, { swellHeightM: 9 })], DEFAULT_PROFILE)).toEqual({ source: 'forecast', score: forecastScore(base, DEFAULT_PROFILE) });
    expect(scoreHour({}, [past(5, 2)], DEFAULT_PROFILE)).toEqual({ source: 'none' });
  });
});

describe('similarFirst (FR6.2)', () => {
  it('puts ratings from similar conditions first, using corrections, and keeps the order otherwise', () => {
    const ratings = [past(1, 1, { swellHeightM: 9 }), past(2, 1, { swellHeightM: 9 }, { swellHeightM: 1.5 }), past(3, 1)];
    expect(similarFirst(ratings, base).map((r) => [r.quality, r.similar])).toEqual([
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
    const ratings = [past(5, 3), past(2, 8), past(1, 1, base, { swellHeightM: 4 })];
    expect(historyScore(base, ratings)).toEqual({ score: 3.5, sizeMiss: 2.5, ratingCount: 2 });
  });

  it('leaves ratings with no size score out of the size average', () => {
    expect(historyScore(base, [past(5, undefined), past(3, 7)])).toEqual({ score: 4, sizeMiss: 2, ratingCount: 2 });
    expect(historyScore(base, [past(5, undefined)])).toEqual({ score: 5, ratingCount: 1 });
  });

  it('is undefined without a similar rating', () => {
    expect(historyScore(base, [past(5, 5, {})])).toBeUndefined();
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
    const ratings = [past(2, 3, { swellHeightM: 3.1 }), past(1, 3, { swellHeightM: 3.1 })];
    expect(scoreSpot(hours, ratings, DEFAULT_PROFILE)).toEqual({ source: 'ratings', ratingCount: 2, score: 1.5, sizeMiss: 2, best: hours[0] });
  });

  it('breaks a tie between rated hours on the size closest to perfect', () => {
    const hours = [hour(8, { swellHeightM: 1 }), hour(12, { swellHeightM: 3 })];
    const ratings = [past(4, 9, { swellHeightM: 1 }), past(4, 4, { swellHeightM: 3 })];
    expect(scoreSpot(hours, ratings, DEFAULT_PROFILE).best).toBe(hours[1]);
  });

  it('has no score without any swell height', () => {
    expect(scoreSpot([hour(9, { windSpeedKmh: 5 })], [past(5, 5)], DEFAULT_PROFILE)).toEqual({ source: 'none', ratingCount: 0 });
    expect(scoreSpot([], [], DEFAULT_PROFILE)).toEqual({ source: 'none', ratingCount: 0 });
  });
});

describe('ranked list and labels (FR7.1, FR7.5)', () => {
  const entry = (spotName: string, over: Partial<BestEntry>): BestEntry => ({
    spotId: spotName,
    spotName,
    locationId: 'l',
    locationName: 'Omaha',
    status: 'ok',
    source: 'forecast',
    ratingCount: 0,
    ...over,
  });

  it('orders by score, then the size closest to perfect, then name, with unscored spots last', () => {
    const list = [
      entry('nothing', { source: 'none', status: 'beyond_forecast' }),
      entry('b-forecast', { score: 4 }),
      entry('a-forecast', { score: 4 }),
      entry('unscored', { source: 'ratings', score: 4, ratingCount: 1 }),
      entry('too-big', { source: 'ratings', score: 4, sizeMiss: 3, ratingCount: 1 }),
      entry('suited', { source: 'ratings', score: 4, sizeMiss: 1, ratingCount: 1 }),
      entry('best', { score: 4.5 }),
    ];
    expect(rankEntries(list).map((e) => e.spotName)).toEqual(['best', 'suited', 'too-big', 'a-forecast', 'b-forecast', 'unscored', 'nothing']);
    expect(list[0]!.spotName).toBe('nothing');
  });

  it('labels where each score came from', () => {
    expect(sourceLabel({ source: 'ratings', ratingCount: 3 })).toBe('from your ratings (3)');
    expect(sourceLabel({ source: 'forecast', ratingCount: 0 })).toBe('from the forecast');
    expect(sourceLabel({ source: 'none', ratingCount: 0 })).toBe('no forecast');
  });
});
