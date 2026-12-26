/** What the forecast chart shows, worked out from the API's reply. No components and no drawing here. */
import { formatDate } from '@angular/common';
import {
  FIRST_DAYLIGHT_HOUR,
  LAST_DAYLIGHT_HOUR,
  compassPoint,
  rankEntries,
  scoreHour,
  scoreSpot,
  tideTurns,
  type Conditions,
  type ForecastDay,
  type HourScore,
  type Profile,
  type SpotWithRatings,
} from '@surftracker/surf-core';
import { NOT_AVAILABLE } from '../conditions-text';
import { addDays } from '../local-time';

/** Hours shown for each day of the week view. Night is left out. */
export const WEEK_HOURS: readonly number[] = [6, 9, 12, 15, 18];
/** Hours shown in the day view: the same daylight hours the scores use. */
export const DAY_HOURS: readonly number[] = Array.from({ length: LAST_DAYLIGHT_HOUR - FIRST_DAYLIGHT_HOUR + 1 }, (_, i) => FIRST_DAYLIGHT_HOUR + i);
export const FORECAST_DAYS = 7;

/** A date and an hour of the day, in the location's own time. */
export interface Moment {
  date: string;
  hour: number;
}

export interface ScoreCell extends HourScore {
  /** The spot's best hour of the day. */
  best: boolean;
}
export interface SpotRow {
  id: string;
  name: string;
  /** One list for each day, with one cell for each hour shown. */
  days: ScoreCell[][];
}
export interface DayBest {
  spotName: string;
  hour: number;
  score: number;
}

export const conditionsAt = (day: ForecastDay | undefined, hour: number): Conditions => day?.hours.find((h) => h.localHour === hour)?.conditions ?? {};

/** A moment as an hour of the day at its place, such as 8.5 for 08:30. Undefined when the day does not hold it. */
export function hourOfDay(day: ForecastDay, at: string): number | undefined {
  const hoursInto = ({ at: start }: { at: string }): number => (Date.parse(at) - Date.parse(start)) / 3_600_000;
  const hour = day.hours.find((h) => hoursInto(h) >= 0 && hoursInto(h) < 1);
  return hour && hour.localHour + hoursInto(hour);
}

/** The day view's hours, with more at either end when needed to reach the one given. */
export function hoursAround(hour: number): readonly number[] {
  const [first, last] = [Math.min(FIRST_DAYLIGHT_HOUR, Math.floor(hour)), Math.max(LAST_DAYLIGHT_HOUR, Math.min(23, Math.ceil(hour)))];
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** The shown hour closest to the one given. */
export const nearestHour = (hours: readonly number[], hour: number): number =>
  hours.reduce((nearest, h) => (Math.abs(h - hour) < Math.abs(nearest - hour) ? h : nearest));

/** First day of the week that shows a date: today for the coming week, otherwise three days before the date. */
export function weekStart(date: string, today: string): string {
  return date >= today && date < addDays(today, FORECAST_DAYS) ? today : addDays(date, -3);
}

export function spotRows(spots: readonly SpotWithRatings[], days: readonly ForecastDay[], hours: readonly number[], profile: Profile): SpotRow[] {
  return spots.map(({ id, name, ratings, facingDeg }) => ({
    id,
    name,
    days: days.map((day) => {
      const bestHour = scoreSpot(day.hours, ratings, profile, facingDeg).best?.localHour;
      return hours.map((hour) => ({ ...scoreHour(conditionsAt(day, hour), ratings, profile, facingDeg), best: hour === bestHour }));
    }),
  }));
}

/** The best spot and hour of a day, ranked as on the Best page. */
export function bestOfDay(day: ForecastDay, spots: readonly SpotWithRatings[], profile: Profile): DayBest | undefined {
  const ranked = rankEntries(spots.map((s) => ({ spotName: s.name, ...scoreSpot(day.hours, s.ratings, profile, s.facingDeg) })));
  const top = ranked.at(0);
  if (top?.score === undefined || !top.best) return undefined;
  return { spotName: top.spotName, hour: top.best.localHour, score: top.score };
}

/** High and low tides in daylight. `hour` is the time of day as a number, such as 8.5 for 08:30. */
export function daylightTides(day: ForecastDay): { hour: number; heightM: number; high: boolean }[] {
  return tideTurns(day.hours.map((h) => h.conditions.tideHeightM ?? null))
    .map((turn) => {
      const index = Math.floor(turn.hour);
      return { ...turn, hour: day.hours[index].localHour + turn.hour - index };
    })
    .filter((turn) => turn.hour >= FIRST_DAYLIGHT_HOUR && turn.hour <= LAST_DAYLIGHT_HOUR);
}

/** Such as Sat 26 Dec. Angular reads a plain date as midnight on this device, so no time zone is given. */
export const shortDate = (date: string): string => formatDate(date, 'EEE d MMM', 'en-US');

/** A time of day such as 08:30, from a number of hours. */
export function clock(hour: number): string {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

const directionText = (deg: number | undefined): string => (deg === undefined ? '' : ` from ${compassPoint(deg)}`);

export function windText({ windSpeedKmh, windDirectionDeg }: Conditions): string {
  return windSpeedKmh === undefined ? `Wind ${NOT_AVAILABLE}` : `Wind ${Math.round(windSpeedKmh)} km/h${directionText(windDirectionDeg)}`;
}
export function swellText({ swellHeightM, swellDirectionDeg, swellPeriodS }: Conditions): string {
  if (swellHeightM === undefined) return `Swell ${NOT_AVAILABLE}`;
  const period = swellPeriodS === undefined ? '' : `, ${Math.round(swellPeriodS)} s`;
  return `Swell ${swellHeightM.toFixed(1)} m${directionText(swellDirectionDeg)}${period}`;
}
export function tideText({ tideHeightM, tideStage, tideRising }: Conditions): string {
  if (tideHeightM === undefined) return `Tide ${NOT_AVAILABLE}`;
  const movement = tideRising === undefined ? undefined : tideRising ? 'rising' : 'falling';
  return ['Tide', tideStage, movement, `${tideHeightM.toFixed(1)} m`].filter(Boolean).join(' ');
}
