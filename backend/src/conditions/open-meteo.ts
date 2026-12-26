/**
 * Requests to Open-Meteo and checks on its replies. No key is needed. Free use is non-commercial, under 10,000
 * calls a day, and needs a visible CC BY 4.0 credit (the frontend shows it).
 *
 * Swell and sea level come from the marine service. Wind comes from the forecast service, or from the archive
 * service for older dates.
 */
export interface Place {
  lat: number;
  lon: number;
}

export type HourlyValues = (number | null)[];

/** One day at a place: the first hour (epoch seconds, midnight there), its time zone and 24 values for each field. */
export interface HourlyReply<Field extends string> {
  startsAt: number;
  timezone: string;
  values: Record<Field, HourlyValues>;
}

/** A place's days in order, or what was wrong with its reply. */
export type PlaceReply<Field extends string> = HourlyReply<Field>[] | Error;

/** Local dates in a row, both ends included. */
export interface DateRange {
  from: string;
  to: string;
}

export type MarineField = 'swellHeightM' | 'swellDirectionDeg' | 'swellPeriodS' | 'seaLevelM';
export type WindField = 'windSpeedKmh' | 'windDirectionDeg';

/** Where to find each field in a reply. */
type FieldNames<Field extends string> = Record<Field, string>;

/**
 * Two wave models in one request. The best match has swell apart from wind waves, but only its average period, which
 * reads seconds short of what buoys report. ECMWF has the peak period people know from surf forecasts, but for the
 * whole sea and only since November 2025.
 */
const MARINE_MODELS = 'best_match,ecmwf_wam';
const MARINE_HOURLY = ['swell_wave_height', 'swell_wave_direction', 'swell_wave_period', 'sea_level_height_msl', 'wave_peak_period'];
/** With more than one model, the service adds the model to each name in the reply. */
const MARINE_FIELDS: FieldNames<Exclude<MarineField, 'swellPeriodS'> | 'averagePeriodS' | 'peakPeriodS'> = {
  swellHeightM: 'swell_wave_height_marine_best_match',
  swellDirectionDeg: 'swell_wave_direction_marine_best_match',
  averagePeriodS: 'swell_wave_period_marine_best_match',
  seaLevelM: 'sea_level_height_msl_marine_best_match',
  peakPeriodS: 'wave_peak_period_ecmwf_wam',
};
const WIND_FIELDS: FieldNames<WindField> = { windSpeedKmh: 'wind_speed_10m', windDirectionDeg: 'wind_direction_10m' };

const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';

export const HOURS = 24;
/**
 * The forecast service holds about three months of past wind; older dates come from the archive, which lags by days.
 * A range goes to one of them by its first date. At 60 days the newest day of a week is still well inside the archive.
 */
const ARCHIVE_AFTER_DAYS = 60;

export interface FetchOptions {
  fetch: typeof fetch;
  timeoutMs: number;
}

function requestUrl(base: string, places: readonly Place[], { from, to }: DateRange, hourly: readonly string[]): string {
  const url = new URL(base);
  url.search = new URLSearchParams({
    // Rounded like the cache key, so a shared day does not depend on who asked first and no exact pin leaves the app.
    latitude: places.map(({ lat }) => lat.toFixed(2)).join(','),
    longitude: places.map(({ lon }) => lon.toFixed(2)).join(','),
    hourly: hourly.join(','),
    wind_speed_unit: 'kmh',
    timezone: 'auto',
    timeformat: 'unixtime',
    start_date: from,
    end_date: to,
  }).toString();
  return url.toString();
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const daysIn = ({ from, to }: DateRange): number => (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;

function hourlyValues(hourly: Record<string, unknown>, name: string, days: number): HourlyValues {
  const values = hourly[name];
  const valid =
    Array.isArray(values) && values.length === HOURS * days && values.every((v) => v === null || (typeof v === 'number' && Number.isFinite(v)));
  if (!valid) throw new Error(`unexpected reply: ${name}`);
  return values as HourlyValues;
}

/** Checks one place's reply before anything uses it. Throws when it is not 24 hours of numbers (or nulls) for each day. */
function parseReply<Field extends string>(body: unknown, days: number, fields: FieldNames<Field>): HourlyReply<Field>[] {
  if (!isObject(body) || !isObject(body.hourly) || typeof body.timezone !== 'string') throw new Error('unexpected reply: not a day of hours');
  const { timezone, hourly } = body;
  new Intl.DateTimeFormat('en-GB', { timeZone: timezone }); // Throws for an unknown time zone.
  const times = hourlyValues(hourly, 'time', days);
  const all = {} as Record<Field, HourlyValues>;
  for (const field of Object.keys(fields) as Field[]) all[field] = hourlyValues(hourly, fields[field], days);
  return Array.from({ length: days }, (_, day) => {
    const [first, end] = [day * HOURS, (day + 1) * HOURS];
    const startsAt = times[first];
    if (startsAt == null) throw new Error('unexpected reply: time');
    const values = {} as Record<Field, HourlyValues>;
    for (const field of Object.keys(fields) as Field[]) values[field] = all[field].slice(first, end);
    return { startsAt, timezone, values };
  });
}

/**
 * One answer for each place, in the order asked: the service gives a list for several places and a single object for
 * one. Matched by position, because the reply's coordinates are moved to the service's own grid. Throws when the
 * number of answers is wrong; one bad answer is an Error in that place's position.
 */
function parseReplies<Field extends string>(body: unknown, count: number, days: number, fields: FieldNames<Field>): PlaceReply<Field>[] {
  const answers: unknown = count === 1 ? [body] : body;
  if (!Array.isArray(answers) || answers.length !== count) throw new Error('unexpected reply: wrong number of places');
  return answers.map((answer: unknown) => {
    try {
      return parseReply(answer, days, fields);
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  });
}

async function getJson(url: string, options: FetchOptions): Promise<unknown> {
  const response = await options.fetch(url, { signal: AbortSignal.timeout(options.timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** The peak period, or the average where there is none. Nothing without swell: ECMWF reaches days further ahead. */
function withSwellPeriod({ values, ...day }: HourlyReply<keyof typeof MARINE_FIELDS>): HourlyReply<MarineField> {
  const { averagePeriodS, peakPeriodS, ...rest } = values;
  const swellPeriodS = rest.swellHeightM.map((height, hour) => (height === null ? null : (peakPeriodS[hour] ?? averagePeriodS[hour])));
  return { ...day, values: { ...rest, swellPeriodS } };
}

/** One request for all the places. The dates are local: they apply to each place in its own time zone. */
export async function fetchMarine(places: readonly Place[], dates: DateRange, options: FetchOptions): Promise<PlaceReply<MarineField>[]> {
  const url = `${requestUrl(MARINE_URL, places, dates, MARINE_HOURLY)}&models=${MARINE_MODELS}`;
  const replies = parseReplies(await getJson(url, options), places.length, daysIn(dates), MARINE_FIELDS);
  return replies.map((reply) => (reply instanceof Error ? reply : reply.map(withSwellPeriod)));
}

/** As fetchMarine, for wind. `daysAgo` is the age of the first date. */
export async function fetchWind(places: readonly Place[], dates: DateRange, daysAgo: number, options: FetchOptions): Promise<PlaceReply<WindField>[]> {
  const base = daysAgo > ARCHIVE_AFTER_DAYS ? ARCHIVE_URL : FORECAST_URL;
  return parseReplies(await getJson(requestUrl(base, places, dates, Object.values(WIND_FIELDS)), options), places.length, daysIn(dates), WIND_FIELDS);
}
