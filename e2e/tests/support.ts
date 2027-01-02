import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { ports } from '../scripts/ports.mjs';

const API = `http://127.0.0.1:${ports.backend}`;
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const headersOf = (sub: string) => ({ Authorization: `Bearer ${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub })}.dev` });
/** The same local user the frontend signs in as when it is built without a login. */
export const headers = headersOf('local-dev-user');
/** Someone else, who is only ever seen through the API. */
export const friend = headersOf('local-friend');

async function clear(request: APIRequestContext, headers: Record<string, string>): Promise<void> {
  const { crew } = (await (await request.get(`${API}/crew`, { headers })).json()) as { crew: { members: { id: string; isYou: boolean }[] } | null };
  const you = crew?.members.find((m) => m.isYou);
  if (you) expect((await request.delete(`${API}/crew/members/${you.id}`, { headers })).status()).toBe(204);
  const reply = await request.get(`${API}/locations`, { headers });
  expect(reply.ok()).toBe(true);
  const { locations } = (await reply.json()) as { locations: { id: string }[] };
  for (const { id } of locations) {
    expect((await request.delete(`${API}/locations/${id}?confirm=true`, { headers })).status()).toBe(204);
  }
}

/** Makes the page's API calls those of someone the server has never seen. */
export async function asNewPerson(page: Page): Promise<typeof headers> {
  const newcomer = headersOf(`local-new-${Date.now()}`);
  await page.route(`${API}/**`, async (route) => {
    const headers = await route.request().allHeaders();
    await route.continue({ headers: headers.authorization ? { ...headers, authorization: newcomer.Authorization } : headers });
  });
  return newcomer;
}

/** Removes the local users' crew, places and ratings, puts the profile back to the default and assistant access to off, and keeps the map from fetching real tiles. */
export async function startClean(page: Page, request: APIRequestContext): Promise<void> {
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await clear(request, headers);
  await clear(request, friend);
  expect((await request.patch(`${API}/profile`, { headers, data: { minSwellM: 0.7, maxSwellM: 1.5, forecastSites: ['Surfline', 'SwellMap'] } })).ok()).toBe(true);
  expect((await request.patch(`${API}/assistant-access`, { headers, data: { access: 'off' } })).ok()).toBe(true);
}

/** Adds a place through the API, for tests that are not about adding places. Gives the spot's id. */
export async function addPlace(request: APIRequestContext, name: string, spotName: string, as = headers): Promise<string> {
  const location = await request.post(`${API}/locations`, { headers: as, data: { name, lat: -36.34, lon: 174.8, facingDeg: 60 } });
  expect(location.status()).toBe(201);
  const [spot] = ((await location.json()) as { spots: [{ id: string }] }).spots;
  expect((await request.patch(`${API}/spots/${spot.id}`, { headers: as, data: { name: spotName, lat: -36.35, lon: 174.78 } })).status()).toBe(200);
  return spot.id;
}

/** Rates a spot through the API, early yesterday in New Zealand: at 07:00, or 06:00 in winter. */
export async function addRating(request: APIRequestContext, spotId: string, scores: { size: number; breaking: number; note: string; worthTrip?: number }, as = headers): Promise<void> {
  const at = `${dateIn(-2)}T18:00:00.000Z`;
  expect((await request.post(`${API}/ratings`, { headers: as, data: { spotId, at, worthTrip: 4, ...scores } })).status()).toBe(201);
}

/** A friend called Dean who has rated Omaha, and has a crew. Gives the invite. */
export async function friendWithCrew(request: APIRequestContext): Promise<string> {
  await addRating(request, await addPlace(request, 'Omaha', 'North end', friend), { size: 9, breaking: 8, note: 'Way too big', worthTrip: 1 }, friend);
  expect((await request.post(`${API}/crew`, { headers: friend, data: { name: 'Dean' } })).status()).toBe(201);
  const reply = await request.post(`${API}/crew/invites`, { headers: friend });
  expect(reply.status()).toBe(201);
  return ((await reply.json()) as { invite: string }).invite;
}

/** The date in New Zealand, where the tests' browser is, some days from today: 2026-12-25. */
export const dateIn = (days: number): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date(Date.now() + days * 86_400_000));

/** The page fits the phone: nothing makes it scroll sideways (NFR2). */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const [content, screen] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(content, `sideways scrolling on ${page.url()}`).toBeLessThanOrEqual(screen);
}

/** Whether the page is narrow enough to have bottom tabs rather than a sidebar. */
export const isPhone = (page: Page): boolean => page.viewportSize()!.width < 768;

/** Opens one of the More items: from the sidebar, or on a phone from the More tab. */
export async function openFromMore(page: Page, testId: string): Promise<void> {
  if (isPhone(page)) await page.getByTestId('nav-more').click();
  await page.getByTestId(testId).click();
}
