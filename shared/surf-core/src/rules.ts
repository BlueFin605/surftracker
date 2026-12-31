import { MAX_SCALE } from './surf-scales';
import { isSameName, type PlaceMatches } from './crew';
import type { Conditions, ForecastLink, LocationInput, NewLocationInput, Profile, RatingInput, SiteRating, SpotInput, Surfcam, TideStage } from './types';

/** Outcome of checking untrusted input. A refusal names the field and says what is wrong in plain words. */
export type Checked<T> = { ok: true; value: T } | { ok: false; field: string; message: string };

export const MAX_NAME = 80;
export const MAX_CREW_NAME = 30;
export const MAX_NOTE = 1000;
export const MAX_SITE_NAME = 40;
export const MAX_SITE_RATING = 40;
export const MAX_FORECAST_SITES = 10;
/** Links of each kind on one place. */
export const MAX_LINKS = 10;
/** More than the sites a person can list, as a surf keeps the ratings of sites since taken off it. */
const MAX_SITE_RATINGS = 20;
export const MAX_URL = 500;
/** The scores the app gives, from a forecast or from past surfs. */
export const MIN_SCORE = 1;
export const MAX_SCORE = 5;
/** Allowed range of the preferred swell, in metres. */
export const PREFERRED_SWELL = { min: 0.1, max: 10 } as const;
export const TIDE_STAGES: readonly TideStage[] = ['low', 'mid', 'high'];

/** The forecast sites a person starts with. */
export const DEFAULT_FORECAST_SITES: readonly string[] = ['Surfline', 'SwellMap'];

export const LOCATION_FIELDS = ['name', 'lat', 'lon', 'forecastLinks', 'surfcams'] as const;
export const SPOT_FIELDS = ['name', 'lat', 'lon', 'facingDeg'] as const;
export const PROFILE_FIELDS = ['minSwellM', 'maxSwellM'] as const;
export const RATING_FIELDS = ['spotId', 'at', 'size', 'breaking', 'worthTrip', 'note', 'corrections', 'siteRatings'] as const;

/** Allowed range of each number in {@link Conditions}. Generous: these stop nonsense, not unusual surf. */
export const CONDITION_LIMITS = {
  swellHeightM: { min: 0, max: 30, label: 'Swell height' },
  swellDirectionDeg: { min: 0, max: 360, label: 'Swell direction' },
  swellPeriodS: { min: 0, max: 40, label: 'Swell period' },
  windDirectionDeg: { min: 0, max: 360, label: 'Wind direction' },
  windSpeedKmh: { min: 0, max: 400, label: 'Wind speed' },
  tideHeightM: { min: -20, max: 20, label: 'Tide height' },
} as const;
export type NumericCondition = keyof typeof CONDITION_LIMITS;
export const NUMERIC_CONDITIONS = Object.keys(CONDITION_LIMITS) as NumericCondition[];

/** An untrusted object: any known field may be there, holding anything. */
type Obj = {
  [Field in (typeof LOCATION_FIELDS | typeof SPOT_FIELDS | typeof PROFILE_FIELDS | typeof RATING_FIELDS)[number] | keyof Conditions]?: unknown;
};

/** Thrown and caught inside this file only, so the parsers read top to bottom. */
class Refused extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

function check<T>(parse: () => T): Checked<T> {
  try {
    return { ok: true, value: parse() };
  } catch (err) {
    if (err instanceof Refused) return { ok: false, field: err.field, message: err.message };
    throw err;
  }
}

const isBlank = (v: unknown): boolean => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

function object(input: unknown, field: string, message: string): Obj {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Refused(field, message);
  return input as Obj;
}

const body = (input: unknown): Obj => object(input, 'body', 'Send the details as an object.');

function text(v: unknown, field: string, label: string, max: number): string {
  const trimmed = typeof v === 'string' ? v.trim() : '';
  if (trimmed === '' || trimmed.length > max) throw new Refused(field, `${label} must be 1 to ${max} characters.`);
  return trimmed;
}

function optionalText(v: unknown, field: string, label: string, max: number): string | undefined {
  return isBlank(v) ? undefined : text(v, field, label, max);
}

function httpsLink(v: unknown, field: string, label: string): string {
  const link = text(v, field, label, MAX_URL);
  let secure = false;
  try {
    secure = new URL(link).protocol === 'https:';
  } catch {
    // Not a URL at all: refused below with the same message.
  }
  if (!secure) throw new Refused(field, `${label} must start with https://`);
  return link;
}

function listOf(v: unknown, field: string, label: string): unknown[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new Refused(field, `${label} must be a list.`);
  return v;
}

function noMoreThan<T>(items: T[], max: number, field: string, label: string): T[] {
  if (items.length > max) throw new Refused(field, `${label} can be no more than ${max}.`);
  return items;
}

/** A list with nothing in it is left out, like any other optional field. */
const orNone = <T>(items: T[]): T[] | undefined => (items.length > 0 ? items : undefined);

const siteName = (v: unknown, field: string): string => text(v, field, "The forecast site's name", MAX_SITE_NAME);

function refuseRepeats(sites: readonly string[], field: string): void {
  const repeated = sites.find((site, i) => sites.slice(0, i).some((earlier) => isSameName(earlier, site)));
  if (repeated !== undefined) throw new Refused(field, `${repeated} is there more than once.`);
}

/** One left without a link is dropped. */
function forecastLinks(v: unknown): ForecastLink[] | undefined {
  const field = 'forecastLinks';
  const links = listOf(v, field, 'The forecast sites').flatMap((item) => {
    const given = object(item, field, 'Each forecast site needs a name and a link.') as Partial<Record<keyof ForecastLink, unknown>>;
    if (isBlank(given.url)) return [];
    const site = siteName(given.site, field);
    return [{ site, url: httpsLink(given.url, field, `The ${site} link`) }];
  });
  return orNone(noMoreThan(links, MAX_LINKS, field, 'Forecast sites on a place'));
}

/** One left without a name or a link is dropped. */
function surfcams(v: unknown): Surfcam[] | undefined {
  const field = 'surfcams';
  const cams = listOf(v, field, 'The surfcams').flatMap((item) => {
    const given = object(item, field, 'Each surfcam needs a link.') as Partial<Record<keyof Surfcam, unknown>>;
    const name = optionalText(given.name, field, "The surfcam's name", MAX_SITE_NAME);
    const label = name === undefined ? 'surfcam' : `${name} surfcam`;
    if (isBlank(given.url)) {
      if (name === undefined) return [];
      throw new Refused(field, `The ${label} needs a link.`);
    }
    return [{ ...present('name', name), url: httpsLink(given.url, field, `The ${label} link`) }];
  });
  return orNone(noMoreThan(cams, MAX_LINKS, field, 'Surfcams on a place'));
}

/** One left without a rating is dropped. */
function siteRatings(v: unknown): SiteRating[] | undefined {
  const field = 'siteRatings';
  const ratings = listOf(v, field, 'The site ratings').flatMap((item) => {
    const given = object(item, field, 'Each site rating needs a site and a rating.') as Partial<Record<keyof SiteRating, unknown>>;
    if (isBlank(given.rating)) return [];
    const site = siteName(given.site, field);
    return [{ site, rating: text(given.rating, field, `The ${site} rating`, MAX_SITE_RATING) }];
  });
  refuseRepeats(ratings.map((r) => r.site), field);
  return orNone(noMoreThan(ratings, MAX_SITE_RATINGS, field, 'Site ratings'));
}

function numberBetween(v: unknown, field: string, label: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new Refused(field, `${label} must be a number between ${min} and ${max}.`);
  }
  return v;
}

function score(v: unknown, field: string, label: string, max: number = MAX_SCALE): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > max) {
    throw new Refused(field, `${label} must be a whole number from 1 to ${max}.`);
  }
  return v;
}

const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** False for dates such as 30 February, which `Date` would silently roll into March. */
function isRealDay(match: RegExpExecArray): boolean {
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isoTime(v: unknown): string {
  const match = typeof v === 'string' ? ISO_TIME.exec(v) : null;
  const ms = match && isRealDay(match) ? Date.parse(match[0]) : Number.NaN;
  if (Number.isNaN(ms)) throw new Refused('at', 'Choose a valid date and time.');
  return new Date(ms).toISOString();
}

function corrections(input: unknown): Conditions {
  if (input === undefined || input === null) return {};
  const given = object(input, 'corrections', 'Corrections must be an object.');
  const result: Conditions = {};
  for (const key of NUMERIC_CONDITIONS) {
    const { min, max, label } = CONDITION_LIMITS[key];
    if (!isBlank(given[key])) result[key] = numberBetween(given[key], `corrections.${key}`, label, min, max);
  }
  if (!isBlank(given.tideStage)) {
    const stage = TIDE_STAGES.find((s) => s === given.tideStage);
    if (!stage) throw new Refused('corrections.tideStage', 'Tide must be low, mid or high.');
    result.tideStage = stage;
  }
  if (!isBlank(given.tideRising)) {
    if (typeof given.tideRising !== 'boolean') throw new Refused('corrections.tideRising', 'Say whether the tide is rising or falling.');
    result.tideRising = given.tideRising;
  }
  return result;
}

const present = <T>(key: string, value: T | undefined): Record<string, T> => (value === undefined ? {} : { [key]: value });

function coordinates(input: Obj): { lat: number; lon: number } {
  return {
    lat: numberBetween(input.lat, 'lat', 'Latitude', -90, 90),
    lon: numberBetween(input.lon, 'lon', 'Longitude', -180, 180),
  };
}

export const parseCoordinates = (input: unknown): Checked<{ lat: number; lon: number }> => check(() => coordinates(body(input)));

export const parseIsoTime = (at: unknown): Checked<string> => check(() => isoTime(at));

/** A calendar date such as 2026-12-27, with no time zone. */
export const parseDate = (date: unknown, field = 'date'): Checked<string> =>
  check(() => {
    const match = typeof date === 'string' ? ISO_DATE.exec(date) : null;
    if (!match || !isRealDay(match)) throw new Refused(field, 'Choose a valid date.');
    return match[0];
  });

const facing = (o: Obj): { facingDeg?: number } =>
  present('facingDeg', isBlank(o.facingDeg) ? undefined : numberBetween(o.facingDeg, 'facingDeg', 'The facing direction', 0, 359));

function location(o: Obj): LocationInput {
  return {
    name: text(o.name, 'name', 'Name', MAX_NAME),
    ...coordinates(o),
    ...present('forecastLinks', forecastLinks(o.forecastLinks)),
    ...present('surfcams', surfcams(o.surfcams)),
  };
}

export const parseLocation = (input: unknown): Checked<LocationInput> => check(() => location(body(input)));

export const parseNewLocation = (input: unknown): Checked<NewLocationInput> =>
  check(() => {
    const o = body(input);
    return { ...location(o), ...facing(o) };
  });

export const parseSpot = (input: unknown): Checked<SpotInput> =>
  check(() => {
    const o = body(input);
    return {
      name: text(o.name, 'name', 'Name', MAX_NAME),
      ...coordinates(o),
      ...facing(o),
    };
  });

export const parseProfile = (input: unknown): Checked<Profile> =>
  check(() => {
    const o = body(input);
    const { min, max } = PREFERRED_SWELL;
    const minSwellM = numberBetween(o.minSwellM, 'minSwellM', 'The smallest swell', min, max);
    const maxSwellM = numberBetween(o.maxSwellM, 'maxSwellM', 'The biggest swell', min, max);
    if (maxSwellM < minSwellM) throw new Refused('maxSwellM', 'The biggest swell cannot be less than the smallest.');
    return { minSwellM, maxSwellM };
  });

/** The names of the forecast sites a person looks at. The list may be empty. */
export const parseForecastSites = (input: unknown): Checked<string[]> =>
  check(() => {
    const field = 'forecastSites';
    if (!Array.isArray(input)) throw new Refused(field, 'The forecast sites must be a list.');
    const sites = noMoreThan(input, MAX_FORECAST_SITES, field, 'Forecast sites').map((site) => siteName(site, field));
    refuseRepeats(sites, field);
    return sites;
  });

/** The name the rest of the crew sees. */
export const parseCrewName = (input: unknown): Checked<string> => check(() => text((body(input) as { name?: unknown }).name, 'name', 'Your name', MAX_CREW_NAME));

function idMap(input: unknown, field: string): Record<string, string> {
  if (isBlank(input)) return {};
  const entries = Object.entries(object(input, field, 'Say which places are the same as an object.'));
  if (!entries.every(([, id]) => typeof id === 'string')) throw new Refused(field, 'Say which places are the same by id.');
  return Object.fromEntries(entries) as Record<string, string>;
}

export const parsePlaceMatches = (input: unknown): Checked<PlaceMatches> =>
  check(() => {
    if (isBlank(input)) return { locations: {}, spots: {} };
    const given = object(input, 'matches', 'Say which places are the same as an object.') as { locations?: unknown; spots?: unknown };
    return { locations: idMap(given.locations, 'matches.locations'), spots: idMap(given.spots, 'matches.spots') };
  });

/** Checks a rating against the given clock. Looked-up conditions or an owner in the input are ignored. */
export const parseRating = (input: unknown, now: Date): Checked<RatingInput> =>
  check(() => {
    const o = body(input);
    const spotId = text(o.spotId, 'spotId', 'Spot', 100);
    const at = isoTime(o.at);
    if (Date.parse(at) > now.getTime()) throw new Refused('at', 'The time cannot be in the future.');
    return {
      spotId,
      at,
      size: score(o.size, 'size', 'Size'),
      breaking: score(o.breaking, 'breaking', 'How it was breaking'),
      ...present('worthTrip', isBlank(o.worthTrip) ? undefined : score(o.worthTrip, 'worthTrip', 'Whether it was worth the trip', MAX_SCORE)),
      ...present('note', optionalText(o.note, 'note', 'Note', MAX_NOTE)),
      corrections: corrections(o.corrections),
      ...present('siteRatings', siteRatings(o.siteRatings)),
    };
  });

/** The editable fields of `current` with `patch` laid over them. `null` clears a field; anything not in `fields` is dropped. */
export function mergePatch(current: object, patch: object, fields: readonly string[]): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const field of fields) {
    const source = Object.hasOwn(patch, field) ? patch : current;
    const value = (source as Record<string, unknown>)[field];
    if (value !== undefined && value !== null) merged[field] = value;
  }
  return merged;
}
