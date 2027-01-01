import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb } from '../src/db-memory';
import { GLOBAL_DAILY_CALLS, PERSON_DAILY_CALLS, createConditionsLookup } from '../src/conditions/lookup';
import { NOW, OMAHA, reply, savedResponses } from './support/open-meteo-fake';

const AT_9AM = '2026-12-26T20:00:00.000Z'; // 09:00 on 27 December at Omaha

function setup(fetchImpl = savedResponses(), now = NOW) {
  const db = createMemoryDb();
  const clock = { now };
  const lookup = createConditionsLookup({ db: () => db, fetch: fetchImpl, now: () => clock.now, timeoutMs: 30 });
  const hosts = () => fetchImpl.mock.calls.map(([url]) => new URL(String(url)).hostname);
  return { db, clock, lookup, fetchImpl, hosts };
}

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('conditions for one time (FR4.2, FR4.4)', () => {
  it('reads swell, wind and tide for the hour from the saved forecast', async () => {
    const { lookup, hosts } = setup();
    expect(await lookup.at('u1', OMAHA, AT_9AM)).toMatchObject({
      status: 'ok',
      conditions: {
        swellHeightM: 0.54,
        swellDirectionDeg: 88,
        swellPeriodS: 7.35,
        windSpeedKmh: 16.8,
        windDirectionDeg: 52,
        tideHeightM: 1.34,
        tideStage: 'high',
        tideRising: true,
      },
    });
    expect(hosts().sort()).toEqual(['api.open-meteo.com', 'marine-api.open-meteo.com']);
  });

  it('uses the archive for older wind and leaves the missing 2025 tide missing (FR4.5)', async () => {
    const { lookup, hosts } = setup();
    const { status, conditions } = await lookup.at('u1', OMAHA, '2025-01-14T20:00:00.000Z');
    expect(status).toBe('ok');
    expect(conditions).toEqual({ swellHeightM: 0.2, swellDirectionDeg: 26, swellPeriodS: 9.85, windSpeedKmh: 13.2, windDirectionDeg: 217 });
    expect(hosts()).toContain('archive-api.open-meteo.com');
  });

  it('corrects its first guess at the local date from the returned day', async () => {
    // 11:30 UTC is 00:30 on the 27th at Omaha (+13), but longitude alone suggests +12 and the 26th.
    const saved = savedResponses();
    const shifted = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.searchParams.get('start_date') !== '2026-12-26') return saved(input);
      url.searchParams.set('start_date', '2026-12-27');
      const body = (await (await saved(url)).json()) as { hourly: { time: number[] } };
      body.hourly.time = body.hourly.time.map((t) => t - 86_400);
      return reply(body);
    });
    const { lookup } = setup(shifted);
    const { conditions } = await lookup.at('u1', OMAHA, '2026-12-26T11:20:00.000Z');
    expect(conditions).toMatchObject({ windSpeedKmh: 5.1, windDirectionDeg: 108 });
  });
});

describe('swell period', () => {
  const PEAK = 'wave_peak_period_ecmwf_wam';
  const at9 = async (change: (hourly: Record<string, (number | null)[]>) => void) => {
    const { lookup } = setup(
      savedResponses((body, _lat, source) => {
        if (source === 'marine') change((body as { hourly: Record<string, (number | null)[]> }).hourly);
        return body;
      }),
    );
    return lookup.at('u1', OMAHA, AT_9AM);
  };

  it('asks for both models in the one marine request', async () => {
    const { lookup, fetchImpl } = setup();
    await lookup.at('u1', OMAHA, AT_9AM);
    const [marine] = fetchImpl.mock.calls.map(([url]) => new URL(String(url))).filter((url) => url.hostname.startsWith('marine'));
    expect(marine!.searchParams.get('models')).toBe('best_match,ecmwf_wam');
  });

  it('is the average period for an hour with no peak period', async () => {
    expect((await at9((hourly) => (hourly[PEAK]![9] = null))).conditions.swellPeriodS).toBe(4.15);
  });

  it('is left out when there is no swell for the hour, though the peak period reaches further ahead', async () => {
    const { lookup } = setup();
    const { status, conditions } = await lookup.at('u1', OMAHA, '2027-01-06T20:00:00.000Z');
    expect(status).toBe('beyond_forecast');
    expect(conditions).not.toHaveProperty('swellPeriodS');
  });

  it('makes the swell unavailable when the reply has no peak period field at all', async () => {
    expect((await at9((hourly) => delete hourly[PEAK])).status).toBe('unavailable');
  });
});

describe('beyond the forecast (FR6.3)', () => {
  it('says so when the swell is empty for a future day, and keeps the wind it has', async () => {
    const { lookup } = setup();
    expect(await lookup.at('u1', OMAHA, '2027-01-06T20:00:00.000Z')).toMatchObject({
      status: 'beyond_forecast',
      conditions: { windSpeedKmh: 22.4, windDirectionDeg: 87 },
    });
  });

  it('makes no call for a date the service would refuse', async () => {
    const { lookup, fetchImpl } = setup();
    expect(await lookup.at('u1', OMAHA, '2027-02-03T20:00:00.000Z')).toMatchObject({ status: 'beyond_forecast', conditions: {} });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('a whole day (FR7.1)', () => {
  it('gives 24 hours labelled in the time zone of the spot', async () => {
    const { lookup } = setup();
    const [{ status, hours }] = await lookup.days('u1', OMAHA, '2026-12-27', 1);
    expect(status).toBe('ok');
    expect(hours.map((h) => h.localHour)).toEqual(Array.from({ length: 24 }, (_, i) => i));
    expect(hours[9]).toMatchObject({ at: AT_9AM, conditions: { swellHeightM: 0.54, tideStage: 'high' } });
  });
});

describe('a week that passes the age where wind moves to the archive', () => {
  it('asks the archive for all of it, once the newest day is long settled there', async () => {
    // The first day is 63 days old and the last is 57.
    const { lookup, fetchImpl } = setup(savedResponses(), new Date('2025-03-18T00:00:00.000Z'));
    await lookup.days('u1', OMAHA, '2025-01-14', 7);
    const wind = fetchImpl.mock.calls.map(([url]) => new URL(String(url))).filter((url) => !url.hostname.startsWith('marine'));
    expect(wind.map((url) => [url.hostname, url.searchParams.get('start_date'), url.searchParams.get('end_date')])).toEqual([
      ['archive-api.open-meteo.com', '2025-01-14', '2025-01-20'],
    ]);
  });
});

describe('cache (NFR3)', () => {
  it('reuses a day for nearby places, other hours and other people', async () => {
    const { lookup, fetchImpl } = setup();
    await lookup.at('u1', OMAHA, AT_9AM);
    await lookup.at('u2', { lat: -36.3412, lon: 174.7899 }, '2026-12-27T01:00:00.000Z');
    await lookup.days('u1', OMAHA, '2026-12-27', 1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('shares one lookup between requests made at the same moment', async () => {
    const { lookup, fetchImpl } = setup();
    await Promise.all([lookup.at('u1', OMAHA, AT_9AM), lookup.at('u1', OMAHA, AT_9AM)]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('keeps a coming day for 3 hours and a past day for 30 days', async () => {
    const { lookup, db, clock, fetchImpl } = setup();
    await lookup.days('u1', OMAHA, '2026-12-27', 1);
    await lookup.days('u1', OMAHA, '2025-01-15', 1);
    const seconds = NOW.getTime() / 1000;
    expect(db.items.get('COND#-36.34,174.79\u0000DAY#2026-12-27')).toMatchObject({ ttl: seconds + 3 * 3600, fetchedAt: NOW.toISOString() });
    expect(db.items.get('COND#-36.34,174.79\u0000DAY#2025-01-15')).toMatchObject({ ttl: seconds + 30 * 86_400 });

    clock.now = new Date(NOW.getTime() + 3 * 3_600_000 + 1000);
    await lookup.days('u1', OMAHA, '2026-12-27', 1);
    await lookup.days('u1', OMAHA, '2025-01-15', 1);
    expect(fetchImpl).toHaveBeenCalledTimes(6);
  });
});

describe('daily caps (NFR3)', () => {
  const usage = (pk: string, count: number) => ({ pk, sk: 'USAGE#2026-12-25', count, ttl: 1 });

  it('counts every outside call against the person and the app', async () => {
    const { lookup, db } = setup();
    await lookup.days('u1', OMAHA, '2026-12-27', 1);
    expect(await db.getItem('AICALLS#u1', 'USAGE#2026-12-25')).toMatchObject({ count: 2, ttl: expect.any(Number) as number });
    expect(await db.getItem('GLOBAL', 'USAGE#2026-12-25')).toMatchObject({ count: 2 });
    expect(GLOBAL_DAILY_CALLS).toBeLessThan(10_000);
  });

  it.each([
    ['app', usage('GLOBAL', GLOBAL_DAILY_CALLS - 1)],
    ['person', usage('AICALLS#u1', PERSON_DAILY_CALLS - 1)],
  ])('stops calling at the %s cap', async (_who, item) => {
    const { lookup, db, fetchImpl } = setup();
    await db.putItem(item);
    expect(await lookup.at('u1', OMAHA, AT_9AM)).toMatchObject({ status: 'unavailable', conditions: {} });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not pass one person's cap to someone asking for the same place at the same moment", async () => {
    const { lookup, db } = setup();
    await db.putItem(usage('AICALLS#u1', PERSON_DAILY_CALLS));
    const [capped, other] = await Promise.all([lookup.at('u1', OMAHA, AT_9AM), lookup.at('u2', OMAHA, AT_9AM)]);
    expect([capped.status, other.status]).toEqual(['unavailable', 'ok']);
  });

  it('still allows the last calls under the cap', async () => {
    const { lookup, db } = setup();
    await db.putItem(usage('AICALLS#u1', PERSON_DAILY_CALLS - 2));
    expect((await lookup.at('u1', OMAHA, AT_9AM)).status).toBe('ok');
  });
});

describe('outages (FR4.5, NFR5)', () => {
  const unavailable = { status: 'unavailable', conditions: {} };

  it.each<[string, () => Promise<Response>]>([
    ['a refused connection', () => Promise.reject(new Error('refused'))],
    ['an error status', async () => reply({ error: true }, 503)],
    ['a body that is not JSON', async () => new Response('<html>')],
    ['a body with the wrong shape', async () => reply({ hourly: { time: [1, 2] } })],
    ['values that are not numbers', async () => reply({ timezone: 'UTC', hourly: { time: Array(24).fill('x') } })],
  ])('answers unavailable after %s, logs it and does not cache it', async (_name, answer) => {
    const { lookup, db } = setup(vi.fn<typeof fetch>(answer));
    expect(await lookup.at('u1', OMAHA, AT_9AM)).toMatchObject(unavailable);
    expect([...db.items.values()].some((i) => i.pk.startsWith('COND#'))).toBe(false);
    expect(String(errorLog.mock.calls[0]?.[0])).toContain('"evt":"conditions_lookup_failed"');
  });

  it('gives up on a slow service', async () => {
    const hang = vi.fn<typeof fetch>(
      (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('timed out')))),
    );
    expect(await setup(hang).lookup.at('u1', OMAHA, AT_9AM)).toMatchObject(unavailable);
  });

  it('keeps the swell and tide when only the wind fails', async () => {
    const saved = savedResponses();
    const { lookup } = setup(vi.fn<typeof fetch>((url) => (String(url).includes('marine') ? saved(url) : Promise.reject(new Error('down')))));
    const result = await lookup.at('u1', OMAHA, AT_9AM);
    expect(result).toMatchObject({ status: 'ok', conditions: { swellHeightM: 0.54, tideStage: 'high' } });
    expect(result.conditions).not.toHaveProperty('windSpeedKmh');
  });

  it('answers unavailable, without calling out, when the counters cannot be read', async () => {
    const { lookup, db, fetchImpl } = setup();
    db.addToCounter = () => Promise.reject(new Error('database down'));
    expect(await lookup.at('u1', OMAHA, AT_9AM)).toMatchObject(unavailable);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
