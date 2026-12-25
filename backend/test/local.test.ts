import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixtureFetch } from '../src/fixture-fetch';
import { subFromToken } from '../src/local-adapter';

const ON = { NODE_ENV: 'development', SURFTRACKER_FIXTURE_FORECAST: '1' };
const now = () => new Date('2026-12-25T08:00:00Z');

describe('saved-forecast mode', () => {
  it.each([{}, { NODE_ENV: 'development' }, { SURFTRACKER_FIXTURE_FORECAST: '1' }, { ...ON, NODE_ENV: 'production' }])('is off for %j', (env) => {
    expect(fixtureFetch(env)).toBeUndefined();
  });

  it('answers any date with the recorded day, moved to that date', async () => {
    const answer = async (host: string, date: string) => {
      const response = await fixtureFetch(ON, now)!(`https://${host}/v1/x?start_date=${date}`);
      return ((await response.json()) as { hourly: Record<string, (number | null)[]> }).hourly;
    };
    const coming = await answer('marine-api.open-meteo.com', '2026-12-30');
    expect(coming.time![0]).toBe(Date.parse('2026-12-29T11:00:00Z') / 1000);
    expect(coming.swell_wave_height![9]).toBe(0.54);
    expect((await answer('marine-api.open-meteo.com', '2027-01-08')).swell_wave_height![9]).toBeNull();
    expect((await answer('api.open-meteo.com', '2024-03-01')).wind_speed_10m![9]).toBe(13.2);
  });

  it('gives a list for several places and a single object for one, like the service', async () => {
    const answer = async (latitude: string) => {
      const query = new URLSearchParams({ start_date: '2026-12-30', latitude });
      return (await fixtureFetch(ON, now)!(`https://marine-api.open-meteo.com/v1/marine?${query}`)).json();
    };
    const one = await answer('-36.34');
    expect(one).toHaveProperty('hourly.swell_wave_height');
    expect(await answer('-36.34,-36.84')).toEqual([one, one]);
  });

  it('cannot be reached from the deployed handlers', () => {
    const src = new URL('../src/', import.meta.url);
    const deployed = [...readdirSync(new URL('handlers/', src)).map((f) => `handlers/${f}`), 'api.ts', 'conditions/lookup.ts', 'conditions/open-meteo.ts'];
    for (const file of deployed) expect(readFileSync(new URL(file, src), 'utf8')).not.toMatch(/fixture|local-adapter/);
  });
});

describe('subFromToken', () => {
  const token = (claims: unknown) => `Bearer e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.dev`;

  it('reads the user of a development token and treats anything else as signed out', () => {
    expect(subFromToken(token({ sub: 'u1' }))).toBe('u1');
    for (const bad of [undefined, 'Bearer nonsense', 'Bearer a.b.c', token({}), token(null)]) expect(subFromToken(bad)).toBeUndefined();
  });
});
