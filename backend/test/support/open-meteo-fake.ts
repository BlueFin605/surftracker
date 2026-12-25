import { vi } from 'vitest';
import beyondForecast from '../fixtures/omaha-beyond-forecast.json';
import forecastDay from '../fixtures/omaha-forecast-day.json';
import noTide from '../fixtures/omaha-2025-no-tide.json';

export const OMAHA = { lat: -36.34, lon: 174.79 };
/** The clock the saved responses were recorded against. */
export const NOW = new Date('2026-12-25T08:00:00.000Z');

type Hourly = Record<string, (number | null)[]>;

const DAYS: Record<string, { marine: { hourly: Hourly }; wind: { hourly: Hourly } }> = {
  '2026-12-27': forecastDay,
  '2025-01-15': noTide,
  '2027-01-07': beyondForecast,
};

export const reply = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

type Source = 'marine' | 'wind';

/** What a request asked for. */
export function asked(input: Parameters<typeof fetch>[0]): { source: Source; date: string; to: string; lats: string[] } {
  const url = new URL(String(input));
  return {
    source: url.hostname.startsWith('marine') ? 'marine' : 'wind',
    date: url.searchParams.get('start_date') ?? '',
    to: url.searchParams.get('end_date') ?? '',
    lats: (url.searchParams.get('latitude') ?? '').split(','),
  };
}

const DAY_S = 86_400;
const FIRST_COMING_DAY = '2026-12-26';
/** The last day with swell in the made-up forecast. */
const LAST_SWELL_DAY = '2027-01-06';

/** The saved day for a date. Other coming days get a saved day moved to that date. */
function dayFor(date: string, source: Source): { hourly: Hourly } | undefined {
  if (DAYS[date]) return structuredClone(DAYS[date][source]);
  if (date < FIRST_COMING_DAY) return undefined;
  const from = date > LAST_SWELL_DAY ? '2027-01-07' : '2026-12-27';
  const day = structuredClone(DAYS[from]![source]);
  const shift = (Date.parse(date) - Date.parse(from)) / 1000;
  day.hourly.time = day.hourly.time!.map((t) => t! + shift);
  return day;
}

/** One reply for the dates in a row, or undefined when one of them is not saved. */
function daysFor(from: string, to: string, source: Source): { hourly: Hourly } | undefined {
  const first = dayFor(from, source);
  for (let at = Date.parse(from) / 1000 + DAY_S; first && at <= Date.parse(to) / 1000; at += DAY_S) {
    const next = dayFor(new Date(at * 1000).toISOString().slice(0, 10), source);
    if (!next) return undefined;
    for (const [field, values] of Object.entries(first.hourly)) values.push(...next.hourly[field]!);
  }
  return first;
}

/**
 * Answers from the saved Omaha responses by date, and fails for other past dates. Never touches the network. Like the
 * service, it gives a list for several places and a single object for one. `change` can alter one place's answer.
 */
export function savedResponses(change: (body: unknown, lat: string, source: Source) => unknown = (body) => body) {
  return vi.fn<typeof fetch>(async (input) => {
    const { source, date, to, lats } = asked(input);
    const day = daysFor(date, to, source);
    if (!day) return reply({ error: true, reason: 'no saved response' }, 500);
    const bodies = lats.map((lat) => change(structuredClone(day), lat, source));
    return reply(bodies.length === 1 ? bodies[0] : bodies);
  });
}
