import { describe, expect, it } from 'vitest';
import { angleBetween, compassPoint, effectiveConditions, tideAt, tideTurns } from '../src/index';

/** Hourly sea level at Omaha on 2026-12-27: high near 10:00, lows near 04:00 and 16:00. */
const LEVELS = [
  0.37, -0.22, -0.76, -1.12, -1.19, -0.94, -0.41, 0.28, 0.92, 1.34, 1.46, 1.28, 0.85, 0.27, -0.32, -0.8, -1.05, -0.98, -0.62, -0.04, 0.56,
  1.03, 1.24, 1.17,
];

describe('effectiveConditions (FR4.3)', () => {
  it('uses the correction when there is one and the looked-up value otherwise', () => {
    const lookedUp = { swellHeightM: 1.2, windSpeedKmh: 10, tideRising: true };
    expect(effectiveConditions(lookedUp, { swellHeightM: 0, tideRising: false })).toEqual({
      swellHeightM: 0,
      windSpeedKmh: 10,
      tideRising: false,
    });
    expect(lookedUp.swellHeightM).toBe(1.2);
  });

  it('leaves a value missing when neither side has it', () => {
    expect(effectiveConditions({}, { swellPeriodS: undefined })).toEqual({});
  });
});

describe('tideAt (FR4.4)', () => {
  it.each([
    [4, 'low', true],
    [5, 'low', true],
    [7, 'mid', true],
    [10, 'high', false],
    [13, 'mid', false],
    [15, 'low', false],
  ])('at hour %i is %s, rising %s', (hour, tideStage, tideRising) => {
    expect(tideAt(LEVELS, hour)).toEqual({ tideHeightM: LEVELS[hour], tideStage, tideRising });
  });

  it('works at both ends of the day', () => {
    expect(tideAt(LEVELS, 0)).toMatchObject({ tideStage: 'mid', tideRising: false });
    expect(tideAt(LEVELS, 23)).toMatchObject({ tideStage: 'high', tideRising: false });
  });

  it('is empty when the level is missing, never zero', () => {
    expect(tideAt(LEVELS.map(() => null), 5)).toEqual({});
    expect(tideAt([], 5)).toEqual({});
  });

  it('gives only the height when too little is known to place it', () => {
    const lonely = LEVELS.map((v, i) => (i === 5 ? v : null));
    expect(tideAt(lonely, 5)).toEqual({ tideHeightM: -0.94 });
  });
});

describe('tideTurns', () => {
  it('finds highs and lows between the hours, in time order', () => {
    // High at 02:24 and every 12.4 hours; low halfway between.
    const levels = Array.from({ length: 24 }, (_, h) => 0.2 + 1.1 * Math.cos(((h - 2.4) / 12.4) * 2 * Math.PI));
    const turns = tideTurns(levels);
    expect(turns.map((t) => t.high)).toEqual([true, false, true, false]);
    [2.4, 8.6, 14.8, 21].forEach((hour, i) => expect(turns[i]!.hour).toBeCloseTo(hour, 1));
    expect(turns[0]!.heightM).toBeCloseTo(1.3, 1);
    expect(turns[1]!.heightM).toBeCloseTo(-0.9, 1);
  });

  it('finds none without levels, or where the level is flat', () => {
    expect(tideTurns([null, null, null])).toEqual([]);
    expect(tideTurns([1, 1, 1, 1])).toEqual([]);
  });
});

describe('compass helpers', () => {
  it.each([
    [350, 10, 20],
    [10, 350, 20],
    [0, 360, 0],
    [90, 270, 180],
    [45, 90, 45],
  ])('the angle between %i and %i is %i, across north too', (a, b, expected) => {
    expect(angleBetween(a, b)).toBe(expected);
  });

  it('names the nearest of 16 points', () => {
    expect([0, 11, 45, 200, 350, 360].map(compassPoint)).toEqual(['N', 'N', 'NE', 'SSW', 'N', 'N']);
  });
});
