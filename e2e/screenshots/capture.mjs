// Takes the landing page's screenshots, and the picture shown when a link is shared, from the local stack.
//   npm run stack:up && npm run screenshots -w e2e
// The places, people and surfs are made up. It clears the local test users first, like the browser tests.
import { chromium, devices, request as api } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ports } from '../scripts/ports.mjs';
import { addRating, dateIn, friend, headers, startClean } from '../tests/support.ts';

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '../../frontend');
const outDir = join(frontend, 'public/screens');
const API = `http://127.0.0.1:${ports.backend}`;
const baseURL = `http://127.0.0.1:${ports.frontend}`;
const PHONE = { width: 375, height: 812 };
/** The features sit side by side, so theirs are shorter. */
const FEATURE = { width: 375, height: 640 };
const PREVIEW = { width: 1200, height: 630 };

const request = await api.newContext();
for (const url of [`${API}/health`, baseURL]) {
  const isUp = await request.get(url).then((reply) => reply.ok(), () => false);
  if (!isUp) {
    console.error(`Nothing answers at ${url}. Start the stack first: npm run stack:up`);
    process.exit(1);
  }
}

async function send(path, data, as = headers) {
  const reply = await request.post(`${API}${path}`, { headers: as, data });
  if (!reply.ok()) throw new Error(`POST ${path} answered ${reply.status()}: ${await reply.text()}`);
  return reply.json();
}

/** Adds a place whose first spot has another name. Gives the spot's id. */
async function addPlace(name, spotName, lat, lon, facingDeg) {
  const { spots } = await send('/locations', { name, lat, lon, facingDeg });
  const reply = await request.patch(`${API}/spots/${spots[0].id}`, { headers, data: { name: spotName } });
  if (!reply.ok()) throw new Error(`The spot at ${name} could not be named`);
  return spots[0].id;
}

async function save(shot, name) {
  const { width, height, size } = await sharp(shot).png({ palette: true, quality: 90, effort: 10 }).toFile(join(outDir, `${name}.png`));
  console.log(`${name}.png ${width}x${height}, ${Math.round(size / 1024)} kB`);
}

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    viewport: PHONE,
    deviceScaleFactor: 2,
    timezoneId: 'Pacific/Auckland',
    locale: 'en-NZ',
    serviceWorkers: 'block',
    baseURL,
  });
  const page = await context.newPage();
  await startClean(page, request);

  const lantern = await addPlace('Lantern Bay', 'The bar', -36.1, 175.1, 60);
  const kelp = await addPlace('Kelp Point', 'Inside', -36.3, 175.2, 100);
  const gannet = await addPlace('Gannet Beach', 'South end', -36.5, 175.3, 20);
  await addPlace('Driftwood Cove', 'Middle', -36.7, 175.4, 250);
  await addRating(request, lantern, { size: 5, breaking: 4, note: 'Clean and fun. Stayed in for two hours.', worthTrip: 5 });
  await send('/ratings', { spotId: lantern, at: `${dateIn(-9)}T18:00:00.000Z`, size: 5, breaking: 5, worthTrip: 5, note: 'As good as it gets here.' });
  await addRating(request, kelp, { size: 4, breaking: 6, note: 'Quick, but worth the walk.', worthTrip: 4 });
  await addRating(request, gannet, { size: 3, breaking: 5, note: 'Too small on the way in.', worthTrip: 2 });

  await page.goto('/best');
  await page.getByTestId('best-tomorrow').click();
  await page.getByTestId('best-place').first().waitFor();
  const best = await page.screenshot();
  await save(best, 'best');

  await page.setViewportSize(FEATURE);
  await page.getByTestId('best-place').first().click();
  await page.getByTestId('score-note').evaluate((note) => note.scrollIntoView());
  await save(await page.screenshot(), 'spot');

  await page.goto('/log/new');
  await page.getByTestId('rating-location').selectOption('Lantern Bay');
  await page.getByTestId('rating-when').fill(`${dateIn(-1)}T07:00`);
  await page.getByTestId('rating-when').blur();
  await page.getByTestId('lookup-status').filter({ hasText: 'Filled in for you' }).waitFor();
  await page.getByTestId('size-5').check();
  await page.getByTestId('breaking-4').check();
  await page.getByTestId('worth-4').check();
  await page.getByTestId('worth-1').evaluate((box) => box.closest('fieldset').scrollIntoView({ block: 'center' }));
  await save(await page.screenshot(), 'log');

  await page.goto('/check');
  await page.getByTestId('check-location').selectOption('Lantern Bay');
  await page.getByTestId('open-day').nth(1).click();
  await page.getByTestId('day-title').waitFor();
  await page.getByTestId('day-title').evaluate((title) => title.parentElement.scrollIntoView());
  await save(await page.screenshot(), 'check');

  await send('/crew', { name: 'Sam' });
  const { invite } = await send('/crew/invites', {});
  await send('/crew/join', { invite, name: 'Mia' }, friend);
  await addRating(request, lantern, { size: 8, breaking: 5, note: 'Bigger than I like, but so good.', worthTrip: 5 }, friend);
  await page.goto('/log');
  await page.getByTestId('person').first().waitFor();
  await page.getByTestId('person').first().evaluate((person) => person.parentElement.scrollIntoView());
  await save(await page.screenshot(), 'crew');

  const picture = await browser.newPage({ viewport: PREVIEW });
  await picture.setContent(`
    <style>
      body { margin: 0; height: 630px; display: flex; gap: 80px; padding: 0 90px; box-sizing: border-box; overflow: hidden;
        background: #00658a; color: #fff; font-family: system-ui, sans-serif; }
      div { flex: 1; align-self: center; }
      svg { width: 110px; }
      h1 { margin: 16px 0; font-size: 84px; }
      p { margin: 0; font-size: 40px; line-height: 1.35; }
      img { width: 380px; height: 823px; margin-top: 70px; border-radius: 28px; box-shadow: 0 12px 60px #0008; }
    </style>
    <div>${readFileSync(join(frontend, 'public/favicon.svg'), 'utf8')}<h1>surftracker</h1><p>Log your surfs.<br>Find your next one.</p></div>
    <img alt="" src="data:image/png;base64,${best.toString('base64')}">`);
  await save(await picture.screenshot(), 'preview');
} finally {
  await browser.close();
  await request.dispose();
}
