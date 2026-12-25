/**
 * Conditions for places and times: cached by place and day, capped each UTC day, and never throwing. Any failure is
 * logged and answered as `unavailable`, so an outage cannot stop a person saving or reading ratings (NFR5).
 *
 * Places wanted together are asked for together, because a request for each place is too slow for a page of them
 * (NFR4). One place is a list of one.
 */
import { tideAt, type Conditions, type ConditionsResult, type HourConditions, type LookupStatus } from '@surftracker/surf-core';
import { conditionsKey, usageKey, type Db, type Key } from '../db';
import {
  HOURS,
  fetchMarine,
  fetchWind,
  type FetchOptions,
  type HourlyReply,
  type HourlyValues,
  type MarineField,
  type Place,
  type PlaceReply,
  type WindField,
} from './open-meteo';

/**
 * Outside calls allowed each UTC day. The free limit is 10,000. One new place and day costs two calls (swell and
 * wind), however many places share a request.
 */
export const GLOBAL_DAILY_CALLS = 8000;
export const PERSON_DAILY_CALLS = 500;
const CALLS_PER_PLACE = 2;

const PLACES_PER_REQUEST = 100;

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
const UNAVAILABLE: LoadedDay = { status: 'unavailable' };

/** A place and its local date. Places that round to the same one share an `id`. */
interface PlaceDay<P extends Place = Place> {
  id: string;
  place: P;
  date: string;
}

interface DayResult {
  status: LookupStatus;
  hours: HourConditions[];
}

export interface ConditionsLookup {
  at(sub: string, place: Place, at: string): Promise<ConditionsResult>;
  day(sub: string, place: Place, date: string): Promise<DayResult>;
  /** `at` for several places in one lookup, in the order given. */
  atEach<P extends Place>(sub: string, places: readonly P[], at: string): Promise<(ConditionsResult & { place: P })[]>;
  /** `day` for several places in one lookup, in the order given. */
  dayEach<P extends Place>(sub: string, places: readonly P[], date: string): Promise<(DayResult & { place: P })[]>;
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

function placeDay<P extends Place>(place: P, date: string): PlaceDay<P> {
  const { pk, sk } = conditionsKey(place.lat, place.lon, date);
  return { id: `${pk} ${sk}`, place, date };
}

/** Split for the service: a request holds places for one date, and at most PLACES_PER_REQUEST of them. */
function groupsOf(wanted: readonly PlaceDay[]): PlaceDay[][] {
  const groups: PlaceDay[][] = [];
  for (const date of new Set(wanted.map((w) => w.date))) {
    const sameDate = wanted.filter((w) => w.date === date);
    for (let i = 0; i < sameDate.length; i += PLACES_PER_REQUEST) groups.push(sameDate.slice(i, i + PLACES_PER_REQUEST));
  }
  return groups;
}

/** Waits for a request and gives each place's reply by position. A failed request, or a bad answer, is logged and left out. */
async function goodReplies<Field extends string>(source: string, request: Promise<PlaceReply<Field>[]>): Promise<(HourlyReply<Field> | undefined)[]> {
  try {
    return (await request).map((reply) => {
      if (!(reply instanceof Error)) return reply;
      logFailure(source, reply);
      return undefined;
    });
  } catch (err) {
    logFailure(source, err);
    return [];
  }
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

function resultAt({ status, day }: LoadedDay, atSeconds: number): ConditionsResult {
  if (!day) return { status, conditions: {} };
  const hour = Math.round((atSeconds - day.startsAt) / HOUR_S);
  return { status, conditions: conditionsAtHour(day, Math.min(HOURS - 1, Math.max(0, hour))) };
}

function resultForDay({ status, day }: LoadedDay): DayResult {
  if (!day) return { status, hours: [] };
  const hours = localHours(day).map((localHour, hour) => ({
    at: new Date((day.startsAt + hour * HOUR_S) * 1000).toISOString(),
    localHour,
    conditions: conditionsAtHour(day, hour),
  }));
  return { status, hours };
}

export function createConditionsLookup({ db, fetch, now, timeoutMs = 4000 }: LookupDeps): ConditionsLookup {
  const options: FetchOptions = { fetch, timeoutMs };
  const inFlight = new Map<string, Promise<LoadedDay>>();
  const nowSeconds = (): number => Math.floor(now().getTime() / 1000);
  const today = (): string => isoDate(nowSeconds());

  /** Adds the calls for these places to one counter, and gives how many of the places were still under its cap. */
  async function claimFrom({ pk, sk }: Key, places: number, cap: number): Promise<number> {
    const calls = places * CALLS_PER_PLACE;
    const before = (await db().addToCounter(pk, sk, calls, nowSeconds() + COUNTER_TTL_S)) - calls;
    return Math.min(places, Math.max(0, Math.floor((cap - before) / CALLS_PER_PLACE)));
  }

  /** How many places both daily allowances let us look up. None when a counter cannot be read. */
  async function claimPlaces(sub: string, places: number): Promise<number> {
    if (places === 0) return 0;
    try {
      const forPerson = await claimFrom(usageKey(sub, today()), places, PERSON_DAILY_CALLS);
      const allowed = forPerson === 0 ? 0 : await claimFrom(usageKey(undefined, today()), forPerson, GLOBAL_DAILY_CALLS);
      if (allowed < places) console.warn(JSON.stringify({ evt: 'conditions_lookup_capped' }));
      return allowed;
    } catch (err) {
      logFailure('lookup', err);
      return 0;
    }
  }

  async function readCache({ place, date }: PlaceDay): Promise<ConditionsDay | undefined> {
    const { pk, sk } = conditionsKey(place.lat, place.lon, date);
    const item = await db().getItem(pk, sk);
    // The table removes expired items late, so check here too.
    return item && Number(item.ttl) > nowSeconds() ? (item as unknown as ConditionsDay) : undefined;
  }

  async function writeCache({ place, date }: PlaceDay, day: ConditionsDay): Promise<void> {
    const isPast = day.startsAt + DAY_S <= nowSeconds();
    const ttl = nowSeconds() + (isPast ? PAST_DAY_TTL_S : COMING_DAY_TTL_S);
    try {
      await db().putItem({ ...conditionsKey(place.lat, place.lon, date), ...day, fetchedAt: now().toISOString(), ttl });
    } catch (err) {
      logFailure('cache', err); // The day itself is good, so still use it.
    }
  }

  /** The answer when it needs no outside call, or undefined when it does. */
  async function answerWithoutCalling(wanted: PlaceDay): Promise<LoadedDay | undefined> {
    const daysAhead = daysBetween(today(), wanted.date);
    if (daysAhead > FURTHEST_DAYS_AHEAD) return { status: 'beyond_forecast' };
    if (wanted.date < EARLIEST_DATE) return UNAVAILABLE;
    try {
      const cached = await readCache(wanted);
      return cached && { status: statusOf(cached, daysAhead > 0), day: cached };
    } catch (err) {
      logFailure('lookup', err);
      return UNAVAILABLE;
    }
  }

  /** Looks up one group, for one date, and adds the days it finds. */
  async function fetchGroup(group: readonly PlaceDay[], found: Map<string, LoadedDay>): Promise<void> {
    const { date } = group[0];
    const daysAhead = daysBetween(today(), date);
    const places = group.map((w) => w.place);
    const [marines, winds] = await Promise.all([
      goodReplies('marine', fetchMarine(places, date, options)),
      goodReplies('wind', fetchWind(places, date, -daysAhead, options)),
    ]);
    await Promise.all(
      group.map(async (wanted, i) => {
        const day = combine(marines[i], winds[i]);
        if (!day) return;
        found.set(wanted.id, { status: marines[i] ? statusOf(day, daysAhead > 0) : 'unavailable', day });
        // Half a day is worth showing but not worth keeping: the next request tries again.
        if (marines[i] && winds[i]) await writeCache(wanted, day);
      }),
    );
  }

  /** The days found, by id. A place left out is unavailable. */
  async function findDays(sub: string, wanted: readonly PlaceDay[]): Promise<Map<string, LoadedDay>> {
    const found = new Map<string, LoadedDay>();
    await Promise.all(
      wanted.map(async (w) => {
        const answer = await answerWithoutCalling(w);
        if (answer) found.set(w.id, answer);
      }),
    );
    const unsaved = wanted.filter((w) => !found.has(w.id));
    const allowed = await claimPlaces(sub, unsaved.length);
    await Promise.all(groupsOf(unsaved.slice(0, allowed)).map((group) => fetchGroup(group, found)));
    return found;
  }

  /**
   * Loads the days in the order given. Each place and day is asked for once, also when a lookup for it is already
   * running for the same person. Lookups are not shared between people, because one may be over their daily cap.
   */
  function loadDays<P extends Place>(sub: string, wanted: readonly PlaceDay<P>[]): Promise<(PlaceDay<P> & LoadedDay)[]> {
    const keyOf = (id: string): string => `${sub} ${id}`;
    const fresh = new Map(wanted.filter((w) => !inFlight.has(keyOf(w.id))).map((w) => [w.id, w]));
    const finding = findDays(sub, [...fresh.values()]);
    for (const id of fresh.keys()) {
      inFlight.set(
        keyOf(id),
        finding.then((found) => found.get(id) ?? UNAVAILABLE).finally(() => inFlight.delete(keyOf(id))),
      );
    }
    return Promise.all(wanted.map(async (w) => ({ ...w, ...(await (inFlight.get(keyOf(w.id)) ?? UNAVAILABLE)) })));
  }

  /** The day at each place that holds this moment. Longitude gives a first guess at the date; the reply settles it. */
  async function loadDaysHolding<P extends Place>(sub: string, places: readonly P[], atSeconds: number): Promise<(PlaceDay<P> & LoadedDay)[]> {
    const guess = ({ lon }: Place): string => isoDate(atSeconds + Math.round(lon / 15) * HOUR_S);
    const first = await loadDays(sub, places.map((place) => placeDay(place, guess(place))));
    const wrong = first.flatMap(({ place, date, day }) => {
      const offset = day ? Math.floor((atSeconds - day.startsAt) / DAY_S) : 0;
      return offset === 0 ? [] : [placeDay(place, addDays(date, Math.sign(offset)))];
    });
    const second = await loadDays(sub, wrong);
    return first.map((loaded) => second.find((s) => s.place === loaded.place) ?? loaded);
  }

  return {
    async at(sub, place, at) {
      const atSeconds = Date.parse(at) / 1000;
      const [loaded] = await loadDaysHolding(sub, [place], atSeconds);
      return resultAt(loaded, atSeconds);
    },
    async day(sub, place, date) {
      const [loaded] = await loadDays(sub, [placeDay(place, date)]);
      return resultForDay(loaded);
    },
    async atEach(sub, places, at) {
      const atSeconds = Date.parse(at) / 1000;
      const loaded = await loadDaysHolding(sub, places, atSeconds);
      return loaded.map((l) => ({ place: l.place, ...resultAt(l, atSeconds) }));
    },
    async dayEach(sub, places, date) {
      const loaded = await loadDays(sub, places.map((place) => placeDay(place, date)));
      return loaded.map((l) => ({ place: l.place, ...resultForDay(l) }));
    },
  };
}
