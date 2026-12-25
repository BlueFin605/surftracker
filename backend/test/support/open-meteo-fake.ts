import { vi } from 'vitest';
import beyondForecast from '../fixtures/omaha-beyond-forecast.json';
import forecastDay from '../fixtures/omaha-forecast-day.json';
import noTide from '../fixtures/omaha-2025-no-tide.json';

export const OMAHA = { lat: -36.34, lon: 174.79 };
/** The clock the saved responses were recorded against. */
export const NOW = new Date('2026-12-25T08:00:00.000Z');

const DAYS: Record<string, { marine: unknown; wind: unknown }> = {
  '2026-12-27': forecastDay,
  '2025-01-15': noTide,
  '2027-01-07': beyondForecast,
};

export const reply = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

type Source = 'marine' | 'wind';

/** What a request asked for. */
export function asked(input: Parameters<typeof fetch>[0]): { source: Source; date: string; lats: string[] } {
  const url = new URL(String(input));
  return {
    source: url.hostname.startsWith('marine') ? 'marine' : 'wind',
    date: url.searchParams.get('start_date') ?? '',
    lats: (url.searchParams.get('latitude') ?? '').split(','),
  };
}

/**
 * Answers from the saved Omaha responses by date, and fails for any other date. Never touches the network. Like the
 * service, it gives a list for several places and a single object for one. `change` can alter one place's answer.
 */
export function savedResponses(change: (body: unknown, lat: string, source: Source) => unknown = (body) => body) {
  return vi.fn<typeof fetch>(async (input) => {
    const { source, date, lats } = asked(input);
    const day = DAYS[date];
    if (!day) return reply({ error: true, reason: 'no saved response' }, 500);
    const bodies = lats.map((lat) => change(structuredClone(day[source]), lat, source));
    return reply(bodies.length === 1 ? bodies[0] : bodies);
  });
}
