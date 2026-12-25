/**
 * Saved Open-Meteo replies for local development and the browser tests, so neither needs the internet or uses up the
 * free allowance. LOCAL SERVER ONLY: imported by local.ts and by nothing under src/handlers.
 *
 * On only when NODE_ENV=development AND SURFTRACKER_FIXTURE_FORECAST=1. Any other combination gives undefined.
 *
 * Every place gets the recorded Omaha day, moved to each date asked for. Dates before 2026 have no tide, and dates more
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

interface SavedReply {
  utc_offset_seconds: number;
  hourly: Record<string, (number | null)[]>;
}

/** One reply holding a saved day for each date, each starting at midnight where it was recorded. */
function joined(dates: readonly string[], savedFor: (date: string) => SavedReply): SavedReply {
  const replies = dates.map((date) => {
    const saved: SavedReply = savedFor(date);
    const midnight = Date.parse(date) / 1000 - saved.utc_offset_seconds;
    const hourly: SavedReply['hourly'] = { ...saved.hourly, time: saved.hourly.time.map((_, hour) => midnight + hour * 3600) };
    return { ...saved, hourly };
  });
  const [first] = replies;
  const hourly = Object.fromEntries(Object.keys(first.hourly).map((field) => [field, replies.flatMap((r) => r.hourly[field])]));
  return { ...first, hourly };
}

function datesBetween(from: string, to: string): string[] {
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  return Array.from({ length: days }, (_, i) => new Date(Date.parse(from) + i * DAY_MS).toISOString().slice(0, 10));
}

export function fixtureFetch(env: NodeJS.ProcessEnv = process.env, now: () => Date = () => new Date()): typeof fetch | undefined {
  if (env.NODE_ENV !== 'development' || env.SURFTRACKER_FIXTURE_FORECAST !== '1') return undefined;
  return async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const dates = datesBetween(url.searchParams.get('start_date') ?? '', url.searchParams.get('end_date') ?? '');
    const source = url.hostname.startsWith('marine') ? 'marine' : 'wind';
    const body = joined(dates, (date) => savedDayFor(date, now())[source]);
    const places = (url.searchParams.get('latitude') ?? '').split(',').length;
    return new Response(JSON.stringify(places === 1 ? body : Array(places).fill(body)));
  };
}
