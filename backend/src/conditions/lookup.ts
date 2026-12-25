/**
 * Conditions for a place and time: cached by place and day, capped each UTC day, and never throwing. Any failure is
 * logged and answered as `unavailable`, so an outage cannot stop a person saving or reading ratings (NFR5).
 */
import { tideAt, type Conditions, type ConditionsResult, type HourConditions, type LookupStatus } from '@surftracker/surf-core';
import { conditionsKey, usageKey, type Db } from '../db';
import { HOURS, fetchMarine, fetchWind, type FetchOptions, type HourlyReply, type HourlyValues, type MarineField, type Place, type WindField } from './open-meteo';

/** Outside calls allowed each UTC day. The free limit is 10,000; one new place and day costs two calls (swell and wind). */
export const GLOBAL_DAILY_CALLS = 8000;
export const PERSON_DAILY_CALLS = 500;
const CALLS_PER_DAY_LOOKUP = 2;

/** The service refuses dates further ahead than this. */
const FURTHEST_DAYS_AHEAD = 15;
/** The service refuses dates before this. */
const EARLIEST_DATE = '1940-01-01';

const HOUR_S = 3600;
const DAY_S = 24 * HOUR_S;
const PAST_DAY_TTL_S = 30 * DAY_S;
const COMING_DAY_TTL_S = 3 * HOUR_S;
const COUNTER_TTL_S = 2 * DAY_S;

/** One stored day: 24 hourly values for one place, from midnight there. */
interface ConditionsDay {
  startsAt: number;
  timezone: string;
  values: Record<MarineField | WindField, HourlyValues>;
}

interface LoadedDay {
  status: LookupStatus;
  day?: ConditionsDay;
}

export interface ConditionsLookup {
  at(sub: string, place: Place, at: string): Promise<ConditionsResult>;
  day(sub: string, place: Place, date: string): Promise<{ status: LookupStatus; hours: HourConditions[] }>;
}

export interface LookupDeps {
  db: () => Db;
  fetch: typeof fetch;
  now: () => Date;
  timeoutMs?: number;
}

const isoDate = (epochSeconds: number): string => new Date(epochSeconds * 1000).toISOString().slice(0, 10);
const addDays = (date: string, days: number): string => isoDate(Date.parse(date) / 1000 + days * DAY_S);
const daysBetween = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / 1000 / DAY_S;

/** Structured line counted by the failed-lookup metric (infrastructure). Holds no place and no person. */
function logFailure(source: string, reason: unknown): void {
  const message = reason instanceof Error ? reason.message : String(reason);
  console.error(JSON.stringify({ evt: 'conditions_lookup_failed', source, reason: message }));
}

function settled<T>(source: string, result: PromiseSettledResult<T>): T | undefined {
  if (result.status === 'fulfilled') return result.value;
  logFailure(source, result.reason);
  return undefined;
}

const missing = (): HourlyValues => Array<null>(HOURS).fill(null);

function combine(marine: HourlyReply<MarineField> | undefined, wind: HourlyReply<WindField> | undefined): ConditionsDay | undefined {
  const either = marine ?? wind;
  if (!either) return undefined;
  return {
    startsAt: either.startsAt,
    timezone: either.timezone,
    values: {
      ...(marine?.values ?? { swellHeightM: missing(), swellDirectionDeg: missing(), swellPeriodS: missing(), seaLevelM: missing() }),
      ...(wind?.values ?? { windSpeedKmh: missing(), windDirectionDeg: missing() }),
    },
  };
}

function conditionsAtHour({ values }: ConditionsDay, hour: number): Conditions {
  const { seaLevelM, ...plain } = values;
  const known = Object.entries(plain).flatMap(([field, hourly]) => (hourly[hour] == null ? [] : [[field, hourly[hour]]]));
  return { ...(Object.fromEntries(known) as Conditions), ...tideAt(seaLevelM, hour) };
}

function localHours({ startsAt, timezone }: ConditionsDay): number[] {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' });
  return Array.from({ length: HOURS }, (_, hour) => Number(format.format(new Date((startsAt + hour * HOUR_S) * 1000))));
}

/** A coming day whose swell is empty is past the end of the swell forecast. */
function statusOf(day: ConditionsDay, isComing: boolean): LookupStatus {
  return isComing && day.values.swellHeightM.every((v) => v === null) ? 'beyond_forecast' : 'ok';
}

export function createConditionsLookup({ db, fetch, now, timeoutMs = 4000 }: LookupDeps): ConditionsLookup {
  const options: FetchOptions = { fetch, timeoutMs };
  const inFlight = new Map<string, Promise<LoadedDay>>();
  const nowSeconds = (): number => Math.floor(now().getTime() / 1000);
  const today = (): string => isoDate(nowSeconds());

  /** Takes the calls out of both daily allowances. False means a cap is reached and nothing may be called. */
  async function claimCalls(sub: string): Promise<boolean> {
    const ttl = nowSeconds() + COUNTER_TTL_S;
    const add = ({ pk, sk }: { pk: string; sk: string }) => db().addToCounter(pk, sk, CALLS_PER_DAY_LOOKUP, ttl);
    if ((await add(usageKey(sub, today()))) > PERSON_DAILY_CALLS) return false;
    return (await add(usageKey(undefined, today()))) <= GLOBAL_DAILY_CALLS;
  }

  async function readCache(place: Place, date: string): Promise<ConditionsDay | undefined> {
    const { pk, sk } = conditionsKey(place.lat, place.lon, date);
    const item = await db().getItem(pk, sk);
    // The table removes expired items late, so check here too.
    return item && Number(item.ttl) > nowSeconds() ? (item as unknown as ConditionsDay) : undefined;
  }

  async function writeCache(place: Place, date: string, day: ConditionsDay): Promise<void> {
    const isPast = day.startsAt + DAY_S <= nowSeconds();
    const ttl = nowSeconds() + (isPast ? PAST_DAY_TTL_S : COMING_DAY_TTL_S);
    try {
      await db().putItem({ ...conditionsKey(place.lat, place.lon, date), ...day, fetchedAt: now().toISOString(), ttl });
    } catch (err) {
      logFailure('cache', err); // The day itself is good, so still use it.
    }
  }

  async function fetchDay(sub: string, place: Place, date: string): Promise<LoadedDay> {
    const daysAhead = daysBetween(today(), date);
    if (daysAhead > FURTHEST_DAYS_AHEAD) return { status: 'beyond_forecast' };
    if (date < EARLIEST_DATE) return { status: 'unavailable' };

    const cached = await readCache(place, date);
    if (cached) return { status: statusOf(cached, daysAhead > 0), day: cached };
    if (!(await claimCalls(sub))) {
      console.warn(JSON.stringify({ evt: 'conditions_lookup_capped' }));
      return { status: 'unavailable' };
    }

    const [marineResult, windResult] = await Promise.allSettled([
      fetchMarine(place, date, options),
      fetchWind(place, date, -daysAhead, options),
    ]);
    const marine = settled('marine', marineResult);
    const wind = settled('wind', windResult);
    const day = combine(marine, wind);
    if (!day) return { status: 'unavailable' };
    // Half a day is worth showing but not worth keeping: the next request tries again.
    if (marine && wind) await writeCache(place, date, day);
    return { status: marine ? statusOf(day, daysAhead > 0) : 'unavailable', day };
  }

  function loadDay(sub: string, place: Place, date: string): Promise<LoadedDay> {
    const key = conditionsKey(place.lat, place.lon, date);
    const id = `${key.pk} ${key.sk}`;
    const running = inFlight.get(id);
    if (running) return running;
    const started = fetchDay(sub, place, date)
      .catch((err: unknown): LoadedDay => {
        logFailure('lookup', err);
        return { status: 'unavailable' };
      })
      .finally(() => inFlight.delete(id));
    inFlight.set(id, started);
    return started;
  }

  /** The day at the place that holds this moment. Longitude gives a first guess at the date; the reply settles it. */
  async function loadDayHolding(sub: string, place: Place, atSeconds: number): Promise<LoadedDay> {
    const guess = isoDate(atSeconds + Math.round(place.lon / 15) * HOUR_S);
    const first = await loadDay(sub, place, guess);
    if (!first.day) return first;
    const offset = Math.floor((atSeconds - first.day.startsAt) / DAY_S);
    return offset === 0 ? first : loadDay(sub, place, addDays(guess, Math.sign(offset)));
  }

  return {
    async at(sub, place, at) {
      const atSeconds = Date.parse(at) / 1000;
      const { status, day } = await loadDayHolding(sub, place, atSeconds);
      if (!day) return { status, conditions: {} };
      const hour = Math.round((atSeconds - day.startsAt) / HOUR_S);
      return { status, conditions: conditionsAtHour(day, Math.min(HOURS - 1, Math.max(0, hour))) };
    },
    async day(sub, place, date) {
      const { status, day } = await loadDay(sub, place, date);
      if (!day) return { status, hours: [] };
      const hours = localHours(day).map((localHour, hour) => ({
        at: new Date((day.startsAt + hour * HOUR_S) * 1000).toISOString(),
        localHour,
        conditions: conditionsAtHour(day, hour),
      }));
      return { status, hours };
    },
  };
}
