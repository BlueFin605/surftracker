import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb } from '../src/db-memory';
import { GLOBAL_DAILY_CALLS, PERSON_DAILY_CALLS, createConditionsLookup } from '../src/conditions/lookup';
import { NOW, OMAHA, asked, reply, savedResponses } from './support/open-meteo-fake';

const DATE = '2026-12-27';
const AT_9AM = '2026-12-26T20:00:00.000Z'; // 09:00 on that date at Omaha

/** Places 0.01 degrees apart, so none share a rounded place. The first is Omaha. */
const places = (count: number) => Array.from({ length: count }, (_, i) => ({ lat: OMAHA.lat - i / 100, lon: OMAHA.lon }));

function setup(fetchImpl = savedResponses()) {
  const db = createMemoryDb();
  const addToCounter = vi.spyOn(db, 'addToCounter');
  const lookup = createConditionsLookup({ db: () => db, fetch: fetchImpl, now: () => NOW, timeoutMs: 30 });
  const requests = () => fetchImpl.mock.calls.map(([url]) => asked(url));
  const count = async (pk: string) => (await db.getItem(pk, 'USAGE#2026-12-25'))?.count;
  const savedPlaces = () => [...db.items.values()].filter((i) => i.pk.startsWith('COND#')).length;
  return { db, addToCounter, lookup, fetchImpl, requests, count, savedPlaces };
}

const statuses = (results: { status: string }[]) => results.map((r) => r.status);

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('asking for places together (NFR4)', () => {
  it('makes one swell and one wind request, and gives each place its own values in order', async () => {
    const ownSwell = savedResponses((body, lat, source) => {
      if (source === 'marine') (body as { hourly: { swell_wave_height_marine_best_match: number[] } }).hourly.swell_wave_height_marine_best_match[9] = -Number(lat);
      return body;
    });
    const { lookup, requests } = setup(ownSwell);
    const results = await lookup.dayEach('u1', places(3), DATE);
    expect(results.map((r) => r.hours[9]?.conditions.swellHeightM)).toEqual([36.34, 36.35, 36.36]);
    expect(results[1]).toMatchObject({ place: places(3)[1], status: 'ok' });
    expect(results[1]!.hours[9]).toMatchObject({ at: AT_9AM, localHour: 9, conditions: { windSpeedKmh: 16.8, tideStage: 'high' } });
    const lats = ['-36.34', '-36.35', '-36.36'];
    expect(requests()).toEqual([
      { source: 'marine', date: DATE, to: DATE, lats },
      { source: 'wind', date: DATE, to: DATE, lats },
    ]);
  });

  it('splits into groups of 100, where a last group of one gets a single object', async () => {
    const { lookup, requests } = setup();
    const results = await lookup.dayEach('u1', places(101), DATE);
    expect(results.every((r) => r.status === 'ok' && r.hours.length === 24)).toBe(true);
    expect(requests().map((r) => r.lats.length).sort()).toEqual([1, 1, 100, 100]);
  });

  it('asks only for places not already saved', async () => {
    const { lookup, requests, count } = setup();
    await lookup.days('u1', OMAHA, DATE, 1);
    expect(statuses(await lookup.dayEach('u1', places(3), DATE))).toEqual(['ok', 'ok', 'ok']);
    expect(requests()[2]!.lats).toEqual(['-36.35', '-36.36']);
    expect(await count('AICALLS#u1')).toBe(6);
    await lookup.dayEach('u1', places(3), DATE);
    expect(requests()).toHaveLength(4);
  });

  it('asks once for two spots at one rounded place, and answers both', async () => {
    const { lookup, requests, count } = setup();
    const [one, other] = [OMAHA, { lat: -36.3412, lon: 174.7899 }];
    const results = await lookup.dayEach('u1', [one, other], DATE);
    expect(results.map((r) => [r.place, r.status])).toEqual([
      [one, 'ok'],
      [other, 'ok'],
    ]);
    expect(requests().map((r) => r.lats)).toEqual([['-36.34'], ['-36.34']]);
    expect(await count('GLOBAL')).toBe(2);
  });

  it('shares a lookup that is already running', async () => {
    const { lookup, requests } = setup();
    await Promise.all([lookup.days('u1', OMAHA, DATE, 1), lookup.dayEach('u1', places(2), DATE)]);
    expect(requests().map((r) => r.lats).sort()).toEqual([['-36.34'], ['-36.34'], ['-36.35'], ['-36.35']]);
  });

  it('looks up the next day when the first guess at the date is wrong', async () => {
    // 11:20 UTC is after midnight at Omaha (+13), but longitude alone suggests +12 and the day before.
    const { lookup, requests } = setup();
    expect(await lookup.at('u1', OMAHA, '2026-12-26T11:20:00.000Z')).toMatchObject({ conditions: { windSpeedKmh: 5.1 } });
    expect(requests().map((r) => r.date)).toEqual(['2026-12-26', '2026-12-26', DATE, DATE]);
  });

  it('makes one swell and one wind request for days in a row, and saves each day', async () => {
    const { lookup, requests, count, savedPlaces } = setup();
    const days = await lookup.days('u1', OMAHA, '2026-12-28', 7);
    expect(days.map((d) => [d.date, d.status, d.hours[0]?.at])).toEqual([
      ['2026-12-28', 'ok', '2026-12-27T11:00:00.000Z'],
      ['2026-12-29', 'ok', '2026-12-28T11:00:00.000Z'],
      ['2026-12-30', 'ok', '2026-12-29T11:00:00.000Z'],
      ['2026-12-31', 'ok', '2026-12-30T11:00:00.000Z'],
      ['2027-01-01', 'ok', '2026-12-31T11:00:00.000Z'],
      ['2027-01-02', 'ok', '2027-01-01T11:00:00.000Z'],
      ['2027-01-03', 'ok', '2027-01-02T11:00:00.000Z'],
    ]);
    expect(requests()).toEqual([
      { source: 'marine', date: '2026-12-28', to: '2027-01-03', lats: ['-36.34'] },
      { source: 'wind', date: '2026-12-28', to: '2027-01-03', lats: ['-36.34'] },
    ]);
    expect(await count('AICALLS#u1')).toBe(2);
    expect(savedPlaces()).toBe(7);

    // The next week along overlaps this one, so only its new days are asked for.
    await lookup.days('u1', OMAHA, '2026-12-31', 7);
    expect(requests()[2]).toMatchObject({ date: '2027-01-04', to: '2027-01-06' });
    expect(await count('AICALLS#u1')).toBe(4);
  });

  it.each(['marine', 'wind'] as const)('keeps a saved day in full when the %s request for the days around it fails', async (failing) => {
    const saved = savedResponses();
    let isDown = false;
    const { lookup, requests } = setup(
      vi.fn<typeof fetch>((url, init) => (isDown && asked(url).source === failing ? Promise.reject(new Error('down')) : saved(url, init))),
    );
    const [before] = await lookup.days('u1', OMAHA, '2026-12-29', 1);
    isDown = true;
    const days = await lookup.days('u1', OMAHA, '2026-12-28', 3);
    expect(requests()[2]).toMatchObject({ date: '2026-12-28', to: '2026-12-30' });
    expect(before!.hours[9]!.conditions).toMatchObject({ swellHeightM: 0.54, windSpeedKmh: 16.8 });
    expect(days[1]).toEqual(before);
  });

  it('never asks past the end of the forecast', async () => {
    const { lookup, requests } = setup();
    const days = await lookup.days('u1', OMAHA, '2027-01-07', 7); // The clock is on 25 December, and 15 days ahead is 9 January.
    expect(statuses(days)).toEqual(Array(7).fill('beyond_forecast'));
    expect(days[6]!.hours).toEqual([]);
    expect(requests()[0]).toMatchObject({ date: '2027-01-07', to: '2027-01-09' });
  });

  it('does nothing for no places', async () => {
    const { lookup, addToCounter, fetchImpl } = setup();
    expect(await lookup.dayEach('u1', [], DATE)).toEqual([]);
    expect(addToCounter).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('daily caps for several places (NFR3)', () => {
  it('updates each counter once, by two for each place', async () => {
    const { lookup, addToCounter, count } = setup();
    await lookup.dayEach('u1', places(20), DATE);
    expect(addToCounter).toHaveBeenCalledTimes(2);
    expect([await count('AICALLS#u1'), await count('GLOBAL')]).toEqual([40, 40]);
  });

  it.each([
    ['person', 'AICALLS#u1', PERSON_DAILY_CALLS],
    ['app', 'GLOBAL', GLOBAL_DAILY_CALLS],
  ])('looks up the places that fit in the last of the %s allowance', async (_who, pk, cap) => {
    const { lookup, db, requests } = setup();
    await db.putItem({ pk, sk: 'USAGE#2026-12-25', count: cap - 5, ttl: 1 });
    expect(statuses(await lookup.dayEach('u1', places(4), DATE))).toEqual(['ok', 'ok', 'unavailable', 'unavailable']);
    expect(requests().map((r) => r.lats)).toEqual([
      ['-36.34', '-36.35'],
      ['-36.34', '-36.35'],
    ]);
    expect(console.warn).toHaveBeenCalledTimes(1);
    // Nothing is left now, not even for one place.
    expect(statuses(await lookup.dayEach('u1', places(4), DATE))).toEqual(['ok', 'ok', 'unavailable', 'unavailable']);
    expect(requests()).toHaveLength(2);
  });

  it('takes from the app allowance only what the person may use', async () => {
    const { lookup, db, count } = setup();
    await db.putItem({ pk: 'AICALLS#u1', sk: 'USAGE#2026-12-25', count: PERSON_DAILY_CALLS - 2, ttl: 1 });
    await lookup.dayEach('u1', places(4), DATE);
    expect(await count('GLOBAL')).toBe(2);
  });
});

describe('failures among several places (NFR5)', () => {
  it('loses only the places of a failed group', async () => {
    const saved = savedResponses();
    const { lookup, savedPlaces } = setup(vi.fn<typeof fetch>(async (input) => (asked(input).lats.length === 100 ? reply({ error: true }, 503) : saved(input))));
    const results = await lookup.dayEach('u1', places(101), DATE);
    expect(statuses(results.slice(0, 100)).every((s) => s === 'unavailable')).toBe(true);
    expect(results[100]).toMatchObject({ status: 'ok' });
    expect(savedPlaces()).toBe(1);
    expect(errorLog).toHaveBeenCalledTimes(2); // One line for each failed request.
  });

  it('keeps the swell and tide of a group whose wind fails, without saving half days', async () => {
    const saved = savedResponses();
    const { lookup, savedPlaces } = setup(vi.fn<typeof fetch>((input) => (asked(input).source === 'marine' ? saved(input) : Promise.reject(new Error('down')))));
    const results = await lookup.dayEach('u1', places(2), DATE);
    expect(statuses(results)).toEqual(['ok', 'ok']);
    expect(results[0]!.hours[9]!.conditions).toMatchObject({ swellHeightM: 0.54 });
    expect(savedPlaces()).toBe(0);
  });

  it.each([
    ['nothing', () => null],
    ['no hours', () => ({ timezone: 'UTC' })],
    ['too few hours', (body: unknown) => ({ ...(body as object), hourly: { time: [1, 2] } })],
    ['an unknown time zone', (body: unknown) => ({ ...(body as object), timezone: 'Nowhere/Land' })],
  ])('loses only the place whose answer has %s', async (_name, spoil) => {
    const { lookup, savedPlaces } = setup(savedResponses((body, lat) => (lat === '-36.35' ? spoil(body) : body)));
    const results = await lookup.dayEach('u1', places(3), DATE);
    expect(statuses(results)).toEqual(['ok', 'unavailable', 'ok']);
    expect(results[1]!.hours).toEqual([]);
    expect(savedPlaces()).toBe(2);
    expect(String(errorLog.mock.calls[0]?.[0])).toContain('"evt":"conditions_lookup_failed"');
  });

  it.each<[string, number, (bodies: unknown) => unknown]>([
    ['too few answers', 3, (bodies) => (bodies as unknown[]).slice(1)],
    ['too many answers', 3, (bodies) => [...(bodies as unknown[]), (bodies as unknown[])[0]]],
    ['a single object for several places', 3, (bodies) => (bodies as unknown[])[0]],
    ['a list for one place', 1, (body) => [body]],
  ])('trusts none of a reply with %s', async (_name, count, spoil) => {
    const saved = savedResponses();
    const { lookup, savedPlaces } = setup(vi.fn<typeof fetch>(async (input) => reply(spoil(await (await saved(input)).json()))));
    const results = await lookup.dayEach('u1', places(count), DATE);
    expect(statuses(results).every((s) => s === 'unavailable')).toBe(true);
    expect(savedPlaces()).toBe(0);
  });

  it('still gives saved places, and calls nothing, when the counters cannot be read', async () => {
    const { lookup, addToCounter, requests } = setup();
    await lookup.days('u1', OMAHA, DATE, 1);
    addToCounter.mockRejectedValue(new Error('database down'));
    expect(statuses(await lookup.dayEach('u1', places(2), DATE))).toEqual(['ok', 'unavailable']);
    expect(requests()).toHaveLength(2);
  });

  it('loses only the place whose saved day cannot be read', async () => {
    const { lookup, db } = setup();
    const getItem = db.getItem.bind(db);
    db.getItem = (pk, sk) => (pk.startsWith('COND#-36.35') ? Promise.reject(new Error('database down')) : getItem(pk, sk));
    expect(statuses(await lookup.dayEach('u1', places(3), DATE))).toEqual(['ok', 'unavailable', 'ok']);
  });
});
