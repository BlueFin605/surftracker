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

/** Answers from the saved Omaha responses by date, and fails for any other date. Never touches the network. */
export function savedResponses() {
  return vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    const day = DAYS[url.searchParams.get('start_date') ?? ''];
    if (!day) return reply({ error: true, reason: 'no saved response' }, 500);
    return reply(url.hostname.startsWith('marine') ? day.marine : day.wind);
  });
}
