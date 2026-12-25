import { compassPoint, type Conditions } from '@surftracker/surf-core';

export interface ConditionLine {
  label: string;
  value: string;
}

export const NOT_AVAILABLE = 'not available';

const direction = (deg: number | undefined): string | undefined => (deg === undefined ? undefined : `from ${compassPoint(deg)} (${Math.round(deg)}°)`);

/** The parts that are known, or "not available" when none is. */
const join = (...parts: (string | undefined)[]): string => parts.filter((p) => p !== undefined).join(' ') || NOT_AVAILABLE;

function tide({ tideHeightM, tideStage, tideRising }: Conditions): string {
  const movement = tideRising === undefined ? undefined : tideRising ? 'rising' : 'falling';
  const height = tideHeightM === undefined ? undefined : `(${tideHeightM.toFixed(1)} m)`;
  return join(tideStage, movement, height);
}

/** Conditions in words, one line each. Wind and swell directions are where they come from. */
export function conditionLines(c: Conditions): ConditionLine[] {
  return [
    { label: 'Swell', value: join(c.swellHeightM === undefined ? undefined : `${c.swellHeightM} m`, direction(c.swellDirectionDeg)) },
    { label: 'Period', value: join(c.swellPeriodS === undefined ? undefined : `${c.swellPeriodS} s`) },
    { label: 'Wind', value: join(c.windSpeedKmh === undefined ? undefined : `${c.windSpeedKmh} km/h`, direction(c.windDirectionDeg)) },
    { label: 'Tide', value: tide(c) },
  ];
}
