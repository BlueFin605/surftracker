import { angleBetween } from './conditions';
import { MAX_SCORE, MIN_SCORE } from './rules';
import type { Conditions, Profile } from './types';

/** Ready-made ranges to choose from. Only the range is saved, so changing one here leaves people's own choices alone. */
export const LEVELS = [
  { name: 'Learner', range: { minSwellM: 0.5, maxSwellM: 1 } },
  { name: 'Intermediate', range: { minSwellM: 0.7, maxSwellM: 1.5 } },
  { name: 'Advanced', range: { minSwellM: 1, maxSwellM: 2 } },
  { name: 'Expert', range: { minSwellM: 1.5, maxSwellM: 3 } },
] as const satisfies readonly { name: string; range: Profile }[];
export type Level = (typeof LEVELS)[number];

/** Used until a person saves their own. */
export const DEFAULT_PROFILE: Profile = LEVELS[1].range;

/** The level a range belongs to; undefined when the person chose their own numbers. */
export const levelOf = ({ minSwellM, maxSwellM }: Profile): Level | undefined =>
  LEVELS.find(({ range }) => range.minSwellM === minSwellM && range.maxSwellM === maxSwellM);

/** Points on a line, in rising order of the first number. Before the first and after the last it stays level. */
type Curve = readonly (readonly [number, number])[];

function valueAt(curve: Curve, x: number): number {
  const next = curve.findIndex(([px]) => x <= px);
  const [end, start] = [curve.at(next), curve[next - 1]];
  if (!end) return 0;
  if (next === -1 || !start) return end[1];
  return start[1] + ((end[1] - start[1]) * (x - start[0])) / (end[0] - start[0]);
}

// Starting values, to adjust against real trips. Each curve gives the share of the score that is kept, 0 to 1.

/** By the angle between where the swell comes from and where the beach faces. Applied to the swell's height. */
const FACING_SHARE: Curve = [[45, 1], [90, 0.5], [135, 0.15]];
/** By seconds between waves. */
const PERIOD_SHARE: Curve = [[5, 0.45], [8, 0.75], [12, 1]];
/** By wind speed in km/h, for wind off the sea, along the beach and off the land. */
const ONSHORE_SHARE: Curve = [[8, 1], [20, 0.55], [35, 0.15]];
const CROSS_SHORE_SHARE: Curve = [[10, 1], [25, 0.65], [45, 0.2]];
const OFFSHORE_SHARE: Curve = [[30, 1], [55, 0.4]];

/** Swell this far below or above the preferred range, as a share of its ends, is worth nothing. */
const TOO_SMALL = 0.3;
const TOO_BIG = 1.8;

const USUAL_PERIOD_S = 8;
/** The period at which a preferred height means what it says. */
const REFERENCE_PERIOD_S = 10;

function sizeShare(swellHeightM: number, { minSwellM, maxSwellM }: Profile): number {
  return valueAt([[minSwellM * TOO_SMALL, 0], [minSwellM, 1], [maxSwellM, 1], [maxSwellM * TOO_BIG, 0]], swellHeightM);
}

/** Wind directions say where the wind comes from, so wind from the way the beach faces is blowing off the sea. */
function windShare({ windSpeedKmh, windDirectionDeg }: Conditions, facingDeg: number | undefined): number {
  if (windSpeedKmh === undefined) return 1;
  const crossShore = valueAt(CROSS_SHORE_SHARE, windSpeedKmh);
  if (facingDeg === undefined || windDirectionDeg === undefined) return crossShore;
  const curve: Curve = [[0, valueAt(ONSHORE_SHARE, windSpeedKmh)], [90, crossShore], [180, valueAt(OFFSHORE_SHARE, windSpeedKmh)]];
  return valueAt(curve, angleBetween(windDirectionDeg, facingDeg));
}

/**
 * FR7.4: general score from swell and wind, 1 to 5, for the swell a person prefers. Undefined without a swell height.
 * The parts are multiplied, so one bad part spoils the surf however good the rest is. It says nothing about safety.
 */
export function forecastScore(conditions: Conditions, profile: Profile, facingDeg?: number): number | undefined {
  const { swellHeightM, swellDirectionDeg, swellPeriodS = USUAL_PERIOD_S } = conditions;
  if (swellHeightM === undefined) return undefined;
  const facing = facingDeg === undefined || swellDirectionDeg === undefined ? 1 : valueAt(FACING_SHARE, angleBetween(swellDirectionDeg, facingDeg));
  // A longer swell breaks bigger: breaking height follows height squared times period (Komar and Gaughan, 1972).
  const height = swellHeightM * facing * Math.sqrt(swellPeriodS / REFERENCE_PERIOD_S);
  const share = sizeShare(height, profile) * valueAt(PERIOD_SHARE, swellPeriodS) * windShare(conditions, facingDeg);
  return MIN_SCORE + (MAX_SCORE - MIN_SCORE) * share;
}
