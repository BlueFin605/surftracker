import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { ports } from '../scripts/ports.mjs';

const API = `http://127.0.0.1:${ports.backend}`;
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
/** The same local user the frontend signs in as when it is built without a login. */
const headers = { Authorization: `Bearer ${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub: 'local-dev-user' })}.dev` };

/** Removes the local user's places and ratings, puts their profile back to the default, and keeps the map from fetching real tiles. */
export async function startClean(page: Page, request: APIRequestContext): Promise<void> {
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  const reply = await request.get(`${API}/locations`, { headers });
  expect(reply.ok()).toBe(true);
  const { locations } = (await reply.json()) as { locations: { id: string }[] };
  for (const { id } of locations) {
    expect((await request.delete(`${API}/locations/${id}?confirm=true`, { headers })).status()).toBe(204);
  }
  expect((await request.patch(`${API}/profile`, { headers, data: { minSwellM: 0.7, maxSwellM: 1.5 } })).ok()).toBe(true);
}

/** Adds a place through the API, for tests that are not about adding places. */
export async function addPlace(request: APIRequestContext, name: string, spotName: string): Promise<void> {
  const location = await request.post(`${API}/locations`, { headers, data: { name, lat: -36.34, lon: 174.8 } });
  expect(location.status()).toBe(201);
  const { id } = (await location.json()) as { id: string };
  const spot = await request.post(`${API}/locations/${id}/spots`, { headers, data: { name: spotName, lat: -36.35, lon: 174.78, facingDeg: 60 } });
  expect(spot.status()).toBe(201);
}

/** The date in New Zealand, where the tests' browser is, some days from today: 2026-12-25. */
export const dateIn = (days: number): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date(Date.now() + days * 86_400_000));

/** The page fits the phone: nothing makes it scroll sideways (NFR2). */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const [content, screen] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(content, `sideways scrolling on ${page.url()}`).toBeLessThanOrEqual(screen);
}
