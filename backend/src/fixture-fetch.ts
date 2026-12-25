/**
 * Saved Open-Meteo replies for local development and the browser tests, so neither needs the internet or uses up the
 * free allowance. LOCAL SERVER ONLY: imported by local.ts and by nothing under src/handlers.
 *
 * On only when NODE_ENV=development AND SURFTRACKER_FIXTURE_FORECAST=1. Any other combination gives undefined.
 *
 * Every place gets the recorded Omaha day, moved to the date asked for. Dates before 2026 have no tide, and dates more
 * than 10 days ahead have no swell, like the real service. Several places get a list and one gets a single object, also
 * like the service.
 */
import beyondForecast from '../test/fixtures/omaha-beyond-forecast.json';
import forecastDay from '../test/fixtures/omaha-forecast-day.json';
import noTide from '../test/fixtures/omaha-2025-no-tide.json';

const FORECAST_DAYS = 10;
const DAY_MS = 86_400_000;

function savedDayFor(date: string, now: Date): typeof forecastDay | typeof beyondForecast | typeof noTide {
  if (date < '2026-01-01') return noTide;
  return Date.parse(date) - now.getTime() > FORECAST_DAYS * DAY_MS ? beyondForecast : forecastDay;
}

/** The saved reply with its hours moved so the first is midnight on `date` at the place it was recorded. */
function movedTo<T extends { utc_offset_seconds: number; hourly: { time: number[] } }>(reply: T, date: string): T {
  const midnight = Date.parse(date) / 1000 - reply.utc_offset_seconds;
  return { ...reply, hourly: { ...reply.hourly, time: reply.hourly.time.map((_, hour) => midnight + hour * 3600) } };
}

export function fixtureFetch(env: NodeJS.ProcessEnv = process.env, now: () => Date = () => new Date()): typeof fetch | undefined {
  if (env.NODE_ENV !== 'development' || env.SURFTRACKER_FIXTURE_FORECAST !== '1') return undefined;
  return async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const date = url.searchParams.get('start_date') ?? '';
    const saved = savedDayFor(date, now());
    const body = url.hostname.startsWith('marine') ? movedTo(saved.marine, date) : movedTo(saved.wind, date);
    const places = (url.searchParams.get('latitude') ?? '').split(',').length;
    return new Response(JSON.stringify(places === 1 ? body : Array(places).fill(body)));
  };
}
