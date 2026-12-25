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

/** One reply: the first hour (epoch seconds, midnight at the place), its time zone and 24 values for each field. */
export interface HourlyReply<Field extends string> {
  startsAt: number;
  timezone: string;
  values: Record<Field, HourlyValues>;
}

export type MarineField = 'swellHeightM' | 'swellDirectionDeg' | 'swellPeriodS' | 'seaLevelM';
export type WindField = 'windSpeedKmh' | 'windDirectionDeg';

const MARINE_FIELDS: Record<MarineField, string> = {
  swellHeightM: 'swell_wave_height',
  swellDirectionDeg: 'swell_wave_direction',
  swellPeriodS: 'swell_wave_period',
  seaLevelM: 'sea_level_height_msl',
};
const WIND_FIELDS: Record<WindField, string> = { windSpeedKmh: 'wind_speed_10m', windDirectionDeg: 'wind_direction_10m' };

const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';

export const HOURS = 24;
/** The forecast service holds about three months of past wind; older dates come from the archive, which lags by days. */
const ARCHIVE_AFTER_DAYS = 60;

export interface FetchOptions {
  fetch: typeof fetch;
  timeoutMs: number;
}

function requestUrl(base: string, { lat, lon }: Place, date: string, fields: Record<string, string>): string {
  const url = new URL(base);
  url.search = new URLSearchParams({
    // Rounded like the cache key, so a shared day does not depend on who asked first and no exact pin leaves the app.
    latitude: lat.toFixed(2),
    longitude: lon.toFixed(2),
    hourly: Object.values(fields).join(','),
    wind_speed_unit: 'kmh',
    timezone: 'auto',
    timeformat: 'unixtime',
    start_date: date,
    end_date: date,
  }).toString();
  return url.toString();
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function hourlyValues(hourly: Record<string, unknown>, name: string): HourlyValues {
  const values = hourly[name];
  const valid =
    Array.isArray(values) && values.length === HOURS && values.every((v) => v === null || (typeof v === 'number' && Number.isFinite(v)));
  if (!valid) throw new Error(`unexpected reply: ${name}`);
  return values as HourlyValues;
}

/** Checks a reply before anything uses it. Throws when it is not 24 hours of numbers (or nulls). */
export function parseReply<Field extends string>(body: unknown, fields: Record<Field, string>): HourlyReply<Field> {
  if (!isObject(body) || !isObject(body.hourly) || typeof body.timezone !== 'string') throw new Error('unexpected reply: not a day of hours');
  const hourly = body.hourly;
  const startsAt = hourlyValues(hourly, 'time')[0];
  if (startsAt == null) throw new Error('unexpected reply: time');
  const values = {} as Record<Field, HourlyValues>;
  for (const field of Object.keys(fields) as Field[]) values[field] = hourlyValues(hourly, fields[field]);
  return { startsAt, timezone: body.timezone, values };
}

async function getJson(url: string, options: FetchOptions): Promise<unknown> {
  const response = await options.fetch(url, { signal: AbortSignal.timeout(options.timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function fetchMarine(place: Place, date: string, options: FetchOptions): Promise<HourlyReply<MarineField>> {
  return parseReply(await getJson(requestUrl(MARINE_URL, place, date, MARINE_FIELDS), options), MARINE_FIELDS);
}

export async function fetchWind(place: Place, date: string, daysAgo: number, options: FetchOptions): Promise<HourlyReply<WindField>> {
  const base = daysAgo > ARCHIVE_AFTER_DAYS ? ARCHIVE_URL : FORECAST_URL;
  return parseReply(await getJson(requestUrl(base, place, date, WIND_FIELDS), options), WIND_FIELDS);
}
