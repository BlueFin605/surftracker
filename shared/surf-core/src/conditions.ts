import type { Conditions, TideStage } from './types';

/** The values to use: the person's correction where there is one, otherwise what was looked up. */
export function effectiveConditions(lookedUp: Conditions, corrections: Conditions): Conditions {
  const known = Object.entries(corrections).filter(([, value]) => value !== undefined);
  return { ...lookedUp, ...Object.fromEntries(known) };
}

/** Smallest angle between two compass directions, 0 to 180. */
export function angleBetween(a: number, b: number): number {
  const difference = Math.abs(a - b) % 360;
  return difference > 180 ? 360 - difference : difference;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'] as const;

/** Nearest of the 16 compass points, e.g. 45 is NE. */
export function compassPoint(deg: number): string {
  return COMPASS[Math.round(deg / 22.5) % COMPASS.length] ?? 'N';
}

export type HourlyLevels = readonly (number | null)[];

/** A high or low tide. `hour` is a position in the hourly levels and usually falls between two of them. */
export interface TideTurn {
  hour: number;
  heightM: number;
  high: boolean;
}

/** Hours of data needed before the day's own highest and lowest stand in for a turning point (one tide cycle is about 12.4 hours). */
const HOURS_IN_A_CYCLE = 13;

/** Hours at which the level turns. `sign` 1 finds highs, -1 finds lows. The first and last hour are never turning points. */
function turningPoints(levels: HourlyLevels, sign: 1 | -1): number[] {
  const found: number[] = [];
  for (let i = 1; i < levels.length - 1; i++) {
    const [before, here, after] = [levels[i - 1], levels[i], levels[i + 1]];
    if (before == null || here == null || after == null) continue;
    if (sign * here >= sign * before && sign * here > sign * after) found.push(i);
  }
  return found;
}

/** Level of the high (or low) nearest in time, or the day's extreme when the day holds no such turning point. */
function neighbouringExtreme(levels: HourlyLevels, index: number, sign: 1 | -1): number | undefined {
  const turns = turningPoints(levels, sign).sort((a, b) => Math.abs(a - index) - Math.abs(b - index));
  const nearest = turns[0] === undefined ? undefined : levels[turns[0]];
  if (nearest != null) return nearest;
  const known = levels.filter((v) => v !== null);
  if (known.length < HOURS_IN_A_CYCLE) return undefined;
  return sign === 1 ? Math.max(...known) : Math.min(...known);
}

function stageOf(level: number, low: number | undefined, high: number | undefined): TideStage | undefined {
  if (low === undefined || high === undefined || high <= low) return undefined;
  const position = (level - low) / (high - low);
  if (position <= 1 / 3) return 'low';
  return position >= 2 / 3 ? 'high' : 'mid';
}

function isRising(levels: HourlyLevels, index: number, here: number): boolean | undefined {
  const next = levels[index + 1];
  if (next != null) return next > here;
  // The last hour of the day has no next hour, so carry on in the direction it was going.
  const previous = levels[index - 1];
  return previous == null ? undefined : here > previous;
}

/**
 * Tide at one hour of a day of hourly sea levels. The stage is the lowest, middle or highest third between the
 * neighbouring low and high. Whatever cannot be worked out is left out.
 */
export function tideAt(levels: HourlyLevels, index: number): Pick<Conditions, 'tideHeightM' | 'tideStage' | 'tideRising'> {
  const here = levels[index];
  if (here == null) return {};
  const tideStage = stageOf(here, neighbouringExtreme(levels, index, -1), neighbouringExtreme(levels, index, 1));
  const tideRising = isRising(levels, index, here);
  return {
    tideHeightM: here,
    ...(tideStage === undefined ? {} : { tideStage }),
    ...(tideRising === undefined ? {} : { tideRising }),
  };
}

/**
 * High and low tides in time order. Each time is an estimate: the top of the curve through the turning hour and the
 * hours either side of it.
 */
export function tideTurns(levels: HourlyLevels): TideTurn[] {
  const turnsOf = (sign: 1 | -1): TideTurn[] =>
    turningPoints(levels, sign).map((i) => {
      const [before, here, after] = [levels[i - 1] ?? 0, levels[i] ?? 0, levels[i + 1] ?? 0];
      const shift = (before - after) / (2 * (before - 2 * here + after)); // Never divides by zero: `here` is beyond `after`.
      return { hour: i + shift, heightM: here - ((before - after) * shift) / 4, high: sign === 1 };
    });
  return [...turnsOf(1), ...turnsOf(-1)].sort((a, b) => a.hour - b.hour);
}
