import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { RatingInput } from '@surftracker/surf-core';
import { fromLocalInput, toLocalInput } from '../../shared/local-time';
import { aLocation, aRating, aSpot, openPage } from '../../testing/page';
import { Log } from './log';
import { RatingPage } from './rating-page';

const LOOKED_UP = { swellHeightM: 0.5, swellDirectionDeg: 45, windSpeedKmh: 12 };
const WHEN = '2026-12-20T09:00';
const at = fromLocalInput(WHEN)!;

function open(url: string, over: object = {}) {
  const api = {
    locations: jest.fn().mockResolvedValue([aLocation({ surflineUrl: 'https://example.com/omaha', spots: [aSpot(), aSpot({ id: 's2', name: 'South end' })] })]),
    ratings: jest.fn().mockResolvedValue([aRating({ at })]),
    conditions: jest.fn().mockResolvedValue({ status: 'ok', conditions: LOOKED_UP }),
    addRating: jest.fn((input: RatingInput) => Promise.resolve(aRating(input))),
    changeRating: jest.fn().mockResolvedValue(aRating()),
    deleteRating: jest.fn().mockResolvedValue(undefined),
    ...over,
  };
  const routes = [
    { path: 'log', component: Log },
    { path: 'log/:ratingId', component: RatingPage },
  ];
  return openPage(routes, url, api).then((page) => ({ ...page, api }));
}
const address = () => TestBed.inject(Router).url;

describe('logging a rating (FR3, FR4, FR5)', () => {
  it('fills in the conditions for the spot and time, and saves only what was corrected', async () => {
    const page = await open('/log/new');
    await page.fill('rating-when', WHEN);
    expect(page.api.conditions).toHaveBeenLastCalledWith('l1', at);
    expect(page.get<HTMLInputElement>('swellHeightM').value).toBe('0.5');
    expect(page.get('swellDirectionDeg-state').textContent).toBe('Looked up: 45, NE');
    expect(page.get('swellPeriodS-state').textContent).toContain('Not available');

    await page.fill('swellHeightM', '0.8');
    await page.fill('swellPeriodS', '9');
    await page.fill('tideStage', 'high');
    await page.fill('tideRising', 'falling');
    expect(page.get('swellHeightM-state').textContent).toBe('Corrected (looked up: 0.5)');
    await page.click('size-2');
    await page.click('quality-4');
    await page.fill('rating-note', 'Glassy');
    await page.fill('surfline-rating', 'Fair');
    await page.click('save-rating');
    expect(page.api.addRating).toHaveBeenCalledWith({
      spotId: 's1',
      at,
      sizeFit: 2,
      quality: 4,
      note: 'Glassy',
      surflineRating: 'Fair',
      corrections: { swellHeightM: 0.8, swellPeriodS: 9, tideStage: 'high', tideRising: false },
    });
    expect(address()).toBe('/log');
  });

  it('goes back to the looked-up value when a corrected box is emptied', async () => {
    const page = await open('/log/new');
    await page.fill('swellHeightM', '0.8');
    await page.fill('swellHeightM', '');
    expect(page.get<HTMLInputElement>('swellHeightM').value).toBe('0.5');
    expect(page.get('swellHeightM-state').textContent).toBe('Looked up');
  });

  it('asks for both scores, and refuses a future time', async () => {
    const page = await open('/log/new');
    await page.click('save-rating');
    expect(page.alert()).toBe('Choose a size score from 1 to 9.');
    await page.click('size-9');
    await page.click('save-rating');
    expect(page.alert()).toBe('Choose a quality score from 1 to 5.');
    await page.click('quality-4');
    await page.fill('rating-when', toLocalInput(new Date(Date.now() + 3_600_000).toISOString()));
    await page.click('save-rating');
    expect(page.alert()).toBe('The time cannot be in the future.');
    expect(page.api.addRating).not.toHaveBeenCalled();
  });

  it('keeps the location and date for the next one, and clears the rest (FR3.3)', async () => {
    const page = await open('/log/new');
    await page.fill('rating-when', WHEN);
    await page.fill('swellHeightM', '0.8');
    await page.click('size-2');
    await page.click('quality-4');
    await page.click('save-and-add');
    expect(page.get('saved').textContent).toContain('Saved.');
    expect(page.get<HTMLInputElement>('rating-when').value).toBe(WHEN);
    expect(page.get<HTMLInputElement>('quality-4').checked).toBe(false);

    await page.fill('rating-spot', 's2');
    await page.click('size-1');
    await page.click('quality-1');
    await page.click('save-rating');
    expect(page.api.addRating).toHaveBeenLastCalledWith({ spotId: 's2', at, sizeFit: 1, quality: 1, corrections: {} });
  });

  it('still saves when the conditions cannot be looked up (FR4.5, NFR5)', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const page = await open('/log/new', { conditions: jest.fn().mockRejectedValue(new Error('down')) });
    expect(page.get('lookup-status').textContent).toContain('could not be looked up');
    expect(page.get('swellHeightM-state').textContent).toContain('Not available');
    await page.click('size-2');
    await page.click('quality-4');
    await page.click('save-rating');
    expect(page.api.addRating).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("links to the location's surf sites (FR5.2)", async () => {
    const page = await open('/log/new');
    expect(page.get('surfline-link').getAttribute('href')).toBe('https://example.com/omaha');
  });
});

describe('changing a rating (FR3.4, FR4.3)', () => {
  it('shows the stored values without looking them up again, and clears an emptied note', async () => {
    const page = await open('/log/r1', { ratings: jest.fn().mockResolvedValue([aRating({ at, note: 'Old', corrections: { swellHeightM: 1 } })]) });
    expect(page.api.conditions).not.toHaveBeenCalled();
    expect(page.get('swellHeightM-state').textContent).toBe('Corrected (looked up: 0.5)');
    await page.fill('rating-note', '');
    await page.click('quality-5');
    await page.click('save-rating');
    expect(page.api.changeRating).toHaveBeenCalledWith('r1', expect.objectContaining({ quality: 5, note: null, corrections: { swellHeightM: 1 } }));
  });

  it('asks for the size of a rating made before sizes were scored for fit', async () => {
    const old = aRating({ at, sizeFit: undefined });
    const page = await open('/log/r1', { ratings: jest.fn().mockResolvedValue([old]) });
    await page.click('save-rating');
    expect(page.alert()).toBe('Choose a size score from 1 to 9.');
    await page.click('size-5');
    await page.click('save-rating');
    expect(page.api.changeRating).toHaveBeenCalledWith('r1', expect.objectContaining({ sizeFit: 5, quality: 4 }));
  });

  it('deletes only after a yes', async () => {
    const page = await open('/log/r1');
    await page.click('delete-rating');
    await page.click('confirm-cancel');
    expect(page.api.deleteRating).not.toHaveBeenCalled();
    await page.click('delete-rating');
    await page.click('confirm-ok');
    expect(page.api.deleteRating).toHaveBeenCalledWith('r1');
    expect(address()).toBe('/log');
  });
});

describe('the log', () => {
  it('shows each rating with its place, scores and corrected conditions', async () => {
    const page = await open('/log', { ratings: jest.fn().mockResolvedValue([aRating({ corrections: { swellHeightM: 1.2 }, note: 'Glassy' })]) });
    const card = page.get('rating').textContent;
    for (const text of ['North end, Omaha', 'Size 2: too small', 'Quality 4 out of 5', '1.2 m from NE (45°)', 'Glassy', 'not available']) expect(card).toContain(text);
  });

  it('names and colours the size, and says when an old rating has none', async () => {
    const sizes = [3, 4, 6, 7, undefined].map((sizeFit, i) => aRating({ id: `r${i}`, sizeFit }));
    const page = await open('/log', { ratings: jest.fn().mockResolvedValue(sizes) });
    expect(page.all('size').map((el) => [el.textContent.trim(), el.className.replace('size ', '')])).toEqual([
      ['Size 3: too small', 'size-small'],
      ['Size 4: perfect size', 'size-perfect'],
      ['Size 6: perfect size', 'size-perfect'],
      ['Size 7: too big', 'size-big'],
      ['Size not scored', 'muted'],
    ]);
  });
});
