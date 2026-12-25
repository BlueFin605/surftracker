import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, LEVELS, forecastScore, levelOf, type Conditions, type Profile } from '../src/index';

const [learner, intermediate, advanced, expert] = LEVELS.map((l) => l.range) as [Profile, Profile, Profile, Profile];
/** Good surf for most: a beach facing north-east with the swell straight on and hardly any wind. */
const GOOD: Conditions = { swellHeightM: 1.2, swellDirectionDeg: 45, swellPeriodS: 12, windSpeedKmh: 5, windDirectionDeg: 45 };
const FACING = 45;
const score = (change: Conditions = {}, profile: Profile = advanced, facingDeg: number | undefined = FACING) =>
  forecastScore({ ...GOOD, ...change }, profile, facingDeg)!;

describe('forecastScore (FR7.4)', () => {
  it('gives full marks to the preferred swell with a long period and little wind', () => {
    expect(score()).toBe(5);
    expect(score({ windSpeedKmh: 15, windDirectionDeg: 225 })).toBe(5); // Off the land.
  });

  it('suits the swell the person prefers', () => {
    const small = LEVELS.map(({ range }) => score({ swellHeightM: 0.5, swellPeriodS: 10 }, range));
    expect(small[0]).toBeGreaterThan(4);
    expect(small[2]).toBeLessThan(3);
    expect(small).toEqual([...small].sort((a, b) => b - a));

    const big = LEVELS.map(({ range }) => score({ swellHeightM: 2.5, swellPeriodS: 10 }, range));
    expect(big[0]).toBe(1);
    expect(big[3]).toBeGreaterThan(4);
    expect(big).toEqual([...big].sort((a, b) => a - b));
  });

  it('is best across the whole preferred range and falls away outside it', () => {
    const at = (swellHeightM: number) => score({ swellHeightM, swellPeriodS: 10 }, { minSwellM: 1, maxSwellM: 2 });
    expect(at(1)).toBeCloseTo(at(2));
    expect(at(1.5)).toBeCloseTo(at(1));
    expect(at(0.7)).toBeLessThan(at(1));
    expect(at(2.5)).toBeLessThan(at(2));
    expect([at(0), at(6)]).toEqual([1, 1]);
  });

  it('works when the smallest and biggest preferred swell are the same', () => {
    const only = { minSwellM: 1, maxSwellM: 1 };
    expect(score({ swellHeightM: 1, swellPeriodS: 10 }, only)).toBeGreaterThan(4);
    expect(score({ swellHeightM: 1.5, swellPeriodS: 10 }, only)).toBeLessThan(4);
  });

  it('counts a swell as bigger when its period is longer', () => {
    // 1 m is as much as a learner wants at 10 s, and too much at 16 s.
    expect(score({ swellHeightM: 1, swellPeriodS: 16 }, learner)).toBeLessThan(score({ swellHeightM: 1, swellPeriodS: 10 }, learner));
    expect(score({ swellHeightM: 1.2, swellPeriodS: 5 }, intermediate)).toBeLessThan(3);
  });

  it('is poor in a strong wind off the sea, whoever is looking', () => {
    for (const { range } of LEVELS) expect(score({ swellHeightM: 1.5, windSpeedKmh: 40 }, range)).toBeLessThan(2);
  });

  it.each([
    ['off the sea', 45],
    ['along the beach', 135],
    ['off the land', 225],
  ])('never rises as wind %s gets stronger', (_name, windDirectionDeg) => {
    const scores = Array.from({ length: 80 }, (_, windSpeedKmh) => score({ windSpeedKmh, windDirectionDeg }));
    for (const [i, s] of scores.entries()) expect(s).toBeLessThanOrEqual(scores[i - 1] ?? 5);
  });

  it('never rises as the wind turns from the land towards the sea', () => {
    for (const windSpeedKmh of [5, 15, 25, 35, 50, 90]) {
      const scores = [225, 180, 135, 90, 45].map((windDirectionDeg) => score({ windSpeedKmh, windDirectionDeg }));
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
    }
  });

  it('counts less of a swell the beach does not face', () => {
    expect(score({ swellDirectionDeg: 90 })).toBe(5);
    expect(score({ swellDirectionDeg: 135 })).toBeLessThan(4);
    expect(score({ swellDirectionDeg: 225 })).toBeLessThan(1.5);
  });

  it('does without what is not known', () => {
    expect(forecastScore({ swellPeriodS: 14, windSpeedKmh: 5 }, advanced, FACING)).toBeUndefined();
    expect(score({ swellPeriodS: undefined })).toBe(score({ swellPeriodS: 8 }));
    expect(score({ windSpeedKmh: undefined })).toBe(5);
    expect(score({ swellDirectionDeg: undefined })).toBe(5);
    // With no facing direction or wind direction, wind counts as blowing along the beach and any swell arrives in full.
    const alongBeach = score({ windSpeedKmh: 25, windDirectionDeg: 135 });
    expect(score({ windSpeedKmh: 25, windDirectionDeg: undefined })).toBe(alongBeach);
    expect(forecastScore({ ...GOOD, swellDirectionDeg: 225, windSpeedKmh: 25 }, advanced)).toBe(alongBeach);
  });

  it('stays within 1 to 5', () => {
    for (const swellHeightM of [0, 0.4, 1.2, 3, 30]) {
      for (const swellPeriodS of [0, 5, 12, 40]) {
        for (const windSpeedKmh of [0, 20, 400]) {
          const s = score({ swellHeightM, swellPeriodS, windSpeedKmh }, expert);
          expect(s).toBeGreaterThanOrEqual(1);
          expect(s).toBeLessThanOrEqual(5);
        }
      }
    }
  });
});

describe('directions either side of north', () => {
  it('are close together, not a full circle apart', () => {
    const across = score({ swellDirectionDeg: 350, windDirectionDeg: 355, windSpeedKmh: 25 }, advanced, 5);
    expect(across).toBeCloseTo(score({ swellDirectionDeg: 60, windDirectionDeg: 55, windSpeedKmh: 25 }, advanced, 45), 10);
    expect(across).toBeLessThan(score({ swellDirectionDeg: 350, windDirectionDeg: 185, windSpeedKmh: 25 }, advanced, 5));
  });
});

describe('levels', () => {
  it('names the level a range belongs to, and nothing for any other range', () => {
    for (const level of LEVELS) expect(levelOf({ ...level.range })).toBe(level);
    expect(levelOf({ minSwellM: 0.5, maxSwellM: 1.1 })).toBeUndefined();
    expect(levelOf(DEFAULT_PROFILE)?.name).toBe('Intermediate');
  });
});
