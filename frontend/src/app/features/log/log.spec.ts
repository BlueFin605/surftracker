import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { RatingInput } from '@surftracker/surf-core';
import { fromLocalInput, toLocalInput } from '../../shared/local-time';
import { aDay, aLocation, aRating, aSpot, openPage } from '../../testing/page';
import { Log } from './log';
import { RatingPage } from './rating-page';

const LOOKED_UP = { swellHeightM: 0.5, swellDirectionDeg: 45, windSpeedKmh: 12 };
const WHEN = '2026-12-20T09:00';
const at = fromLocalInput(WHEN)!;

const LINKS = {
  forecastLinks: [{ site: 'Windguru', url: 'https://example.com/omaha' }],
  surfcams: [{ url: 'https://example.com/cam' }, { name: 'North end', url: 'https://example.com/cam2' }],
};

function open(url: string, over: object = {}) {
  const api = {
    locations: jest.fn().mockResolvedValue([aLocation({ ...LINKS, spots: [aSpot(), aSpot({ id: 's2', name: 'South end' })] })]),
    ratings: jest.fn().mockResolvedValue([aRating({ at })]),
    profile: jest.fn().mockResolvedValue({ forecastSites: ['Surfline', 'Windguru'] }),
    conditions: jest.fn().mockResolvedValue({ status: 'ok', conditions: LOOKED_UP, day: aDay() }),
    ratingDay: jest.fn().mockResolvedValue(aDay()),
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
    await page.click('breaking-4');
    await page.click('worth-5');
    await page.fill('rating-note', 'Glassy');
    await page.fill('site-rating-1', 'Fair');
    await page.click('save-rating');
    expect(page.api.addRating).toHaveBeenCalledWith({
      spotId: 's1',
      at,
      size: 2,
      breaking: 4,
      worthTrip: 5,
      note: 'Glassy',
      siteRatings: [{ site: 'Windguru', rating: 'Fair' }],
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

  it('asks for both scores and the answer, and refuses a future time', async () => {
    const page = await open('/log/new');
    await page.click('save-rating');
    expect(page.alert()).toBe('Choose a size score from 1 to 9.');
    await page.click('size-9');
    await page.click('save-rating');
    expect(page.alert()).toBe('Choose how it was breaking, from 1 to 9.');
    await page.click('breaking-4');
    await page.click('save-rating');
    expect(page.alert()).toBe('Say whether it was worth the trip.');
    expect([1, 2, 3, 4, 5].filter((n) => page.get<HTMLInputElement>(`worth-${n}`).checked)).toEqual([]);
    await page.click('worth-1');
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
    await page.click('breaking-4');
    await page.click('worth-3');
    await page.click('save-and-add');
    expect(page.get('saved').textContent).toContain('Saved.');
    expect(page.get<HTMLInputElement>('rating-when').value).toBe(WHEN);
    expect(page.get<HTMLInputElement>('breaking-4').checked).toBe(false);
    expect(page.get<HTMLInputElement>('worth-3').checked).toBe(false);

    await page.fill('rating-spot', 's2');
    await page.click('size-1');
    await page.click('breaking-1');
    await page.click('worth-2');
    await page.click('save-rating');
    expect(page.api.addRating).toHaveBeenLastCalledWith({ spotId: 's2', at, size: 1, breaking: 1, worthTrip: 2, corrections: {} });
  });

  it('still saves when the conditions cannot be looked up (FR4.5, NFR5)', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const page = await open('/log/new', { conditions: jest.fn().mockRejectedValue(new Error('down')) });
    expect(page.get('lookup-status').textContent).toContain('could not be looked up');
    expect(page.get('swellHeightM-state').textContent).toContain('Not available');
    await page.click('size-2');
    await page.click('breaking-4');
    await page.click('worth-4');
    await page.click('save-rating');
    expect(page.api.addRating).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("says so when the person's forecast sites could not be loaded, and still offers the usual ones", async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const page = await open('/log/new', { profile: jest.fn().mockRejectedValue(new Error('x')) });
    expect(page.get('sites-problem').textContent).toContain('could not be loaded');
    expect(page.all('site-rating-1')).toHaveLength(1);
    warn.mockRestore();
  });

  it('names the places that have no spot to log at', async () => {
    const page = await open('/log/new', { locations: jest.fn().mockResolvedValue([aLocation(), aLocation({ id: 'l2', name: 'Piha', spots: [] })]) });
    expect(page.get('without-spots').textContent).toContain('no spots yet: Piha.');
    expect(page.get<HTMLSelectElement>('rating-location').options).toHaveLength(2); // Omaha, and nothing chosen.
  });

  it("links to the location's forecast sites and surfcams (FR5.2)", async () => {
    const page = await open('/log/new');
    const links = (id: string) => page.all(id).map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links('forecast-link')).toEqual([['Windguru', 'https://example.com/omaha']]);
    expect(links('surfcam-link')).toEqual([
      ['Surfcam', 'https://example.com/cam'],
      ['Surfcam: North end', 'https://example.com/cam2'],
    ]);
  });

  it('opens the current surfcam picture on every click, and a surfcam page as it was saved', async () => {
    const now = jest.spyOn(Date, 'now');
    const surfcams = [{ url: 'https://example.com/cam.jpg' }, { url: 'https://example.com/cam' }];
    const page = await open('/log/new', { locations: jest.fn().mockResolvedValue([aLocation({ surfcams })]) });
    const [picture, site] = page.all('surfcam-link') as HTMLAnchorElement[];
    now.mockReturnValue(1000);
    picture.click();
    expect(picture.href).toBe('https://example.com/cam.jpg?t=1000');
    now.mockReturnValue(2000);
    picture.dispatchEvent(new MouseEvent('auxclick', { button: 1 })); // The middle button opens a tab too.
    expect(picture.href).toBe('https://example.com/cam.jpg?t=2000');
    site.click();
    expect(site.href).toBe('https://example.com/cam');
    now.mockRestore();
  });

  it('never makes an unsafe surfcam address live, even when clicked', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); // Angular reports the address it blocks.
    const surfcams = [{ url: 'javascript:alert(1)' }, { url: 'javascript:alert(1)//a.jpg' }];
    const page = await open('/log/new', { locations: jest.fn().mockResolvedValue([aLocation({ surfcams })]) });
    for (const link of page.all('surfcam-link') as HTMLAnchorElement[]) {
      link.dispatchEvent(new MouseEvent('auxclick', { button: 1 }));
      expect(link.href).toMatch(/^unsafe:/);
    }
    warn.mockRestore();
  });
});

describe('changing a rating (FR3.4, FR4.3)', () => {
  it('keeps what a site said after it is off the list, and clears one emptied', async () => {
    const siteRatings = [
      { site: 'MetService', rating: '7' },
      { site: 'windguru', rating: 'Good' },
    ];
    const page = await open('/log/r1', { ratings: jest.fn().mockResolvedValue([aRating({ at, siteRatings })]) });
    const boxes = [0, 1, 2].map((i) => page.get<HTMLInputElement>(`site-rating-${i}`).value);
    expect(boxes).toEqual(['', 'Good', '7']); // Surfline and Windguru from the list, then MetService.
    await page.fill('site-rating-1', '');
    await page.click('save-rating');
    expect(page.api.changeRating).toHaveBeenLastCalledWith('r1', expect.objectContaining({ siteRatings: [{ site: 'MetService', rating: '7' }] }));
  });

  it('clears the site ratings when all are emptied', async () => {
    const page = await open('/log/r1', { ratings: jest.fn().mockResolvedValue([aRating({ at, siteRatings: [{ site: 'Surfline', rating: 'Fair' }] })]) });
    await page.fill('site-rating-0', '');
    await page.click('save-rating');
    expect(page.api.changeRating).toHaveBeenLastCalledWith('r1', expect.objectContaining({ siteRatings: null }));
  });

  it('shows the stored values without looking them up again, and clears an emptied note', async () => {
    const page = await open('/log/r1', { ratings: jest.fn().mockResolvedValue([aRating({ at, note: 'Old', corrections: { swellHeightM: 1 } })]) });
    expect(page.api.conditions).not.toHaveBeenCalled();
    expect(page.get('swellHeightM-state').textContent).toBe('Corrected (looked up: 0.5)');
    await page.fill('rating-note', '');
    await page.click('breaking-5');
    await page.click('save-rating');
    expect(page.api.changeRating).toHaveBeenCalledWith('r1', expect.objectContaining({ breaking: 5, note: null, corrections: { swellHeightM: 1 } }));
  });

  it('asks an older rating whether it was worth the trip before saving a change', async () => {
    const page = await open('/log/r1', { ratings: jest.fn().mockResolvedValue([aRating({ at, worthTrip: undefined })]) });
    await page.click('save-rating');
    expect(page.alert()).toBe('Say whether it was worth the trip.');
    expect(page.api.changeRating).not.toHaveBeenCalled();
    await page.click('worth-2');
    await page.click('save-rating');
    expect(page.api.changeRating).toHaveBeenCalledWith('r1', expect.objectContaining({ worthTrip: 2 }));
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

describe("the surf's day", () => {
  const SURF = '2026-12-20T20:30:00.000Z'; // 09:30 at the location, whatever this device's time zone is.
  const stored = (over: object = {}) => ({ ratings: jest.fn().mockResolvedValue([aRating({ at: SURF })]), ...over });

  it('shows the kept day with a line at the time of the surf, and other hours can still be read', async () => {
    const page = await open('/log/r1', stored());
    expect(page.api.ratingDay).toHaveBeenCalledWith('r1');
    expect(page.api.conditions).not.toHaveBeenCalled();
    expect(page.get('marked-time').textContent).toBe('Your surf 09:30');
    expect(page.get('swell-caption').textContent).toContain('1.0 m'); // From 10:00, as saved with the surf.
    page.get('forecast-chart').dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    await page.settle();
    expect(page.get('swell-caption').textContent).toContain('2.0 m');
    expect(page.get('marked-time').textContent).toBe('Your surf 09:30');
    expect(page.all('score')).toHaveLength(0);
  });

  it('reaches a surf outside the usual daylight hours', async () => {
    const page = await open('/log/r1', stored({ ratings: jest.fn().mockResolvedValue([aRating({ at: '2026-12-20T15:45:00.000Z' })]) }));
    expect(page.get('marked-time').textContent).toBe('Your surf 04:45');
    expect(page.get('forecast-chart').getAttribute('aria-valuemax')).toBe('16');
  });

  it('has the day kept when opening a surf saved during an outage', async () => {
    const page = await open('/log/r1', stored({ ratings: jest.fn().mockResolvedValue([aRating({ at: SURF, lookedUp: {} })]) }));
    expect(page.api.conditions).toHaveBeenCalledTimes(1);
    expect(page.api.ratingDay).toHaveBeenCalledWith('r1');
    expect(page.get('marked-time').textContent).toBe('Your surf 09:30');
  });

  it('moves the line when the time is changed', async () => {
    const page = await open('/log/r1', stored());
    await page.fill('rating-when', toLocalInput('2026-12-21T01:00:00.000Z'));
    expect(page.get('marked-time').textContent).toBe('Your surf 14:00');
  });

  it('leaves the chart out when the day is not known, and the rating can still be changed', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failed = await open('/log/r1', stored({ ratingDay: jest.fn().mockRejectedValue(new Error('down')) }));
    expect(failed.all('logged-day')).toHaveLength(0);
    await failed.click('save-rating');
    expect(failed.api.changeRating).toHaveBeenCalled();
    TestBed.resetTestingModule();
    const empty = await open('/log/r1', stored({ ratingDay: jest.fn().mockResolvedValue(aDay({ status: 'unavailable', hours: [] })) }));
    expect(empty.all('logged-day')).toHaveLength(0);
    warn.mockRestore();
  });
});

describe("a crew member's rating", () => {
  const sams = { ...aRating({ id: 'r2', at: '2026-12-20T20:30:00.000Z', size: 9, note: 'Too big' }), by: { id: 'm2', name: 'Sam' } };
  const both = () => jest.fn().mockResolvedValue([sams, aRating({ at })]);
  beforeEach(() => localStorage.clear());

  it('is named in the log, and can be hidden', async () => {
    const page = await open('/log', { ratings: both() });
    expect(page.all('who').map((el) => el.textContent)).toEqual(['Sam', 'You']);
    const [you, sam] = page.all('person');
    expect([you.textContent, sam.textContent, sam.getAttribute('aria-pressed')]).toEqual(['You', 'Sam', 'true']);
    sam.click();
    await page.settle();
    expect(page.all('who').map((el) => el.textContent)).toEqual(['You']);
    expect(sam.getAttribute('aria-pressed')).toBe('false');
    you.click();
    await page.settle();
    expect(page.text()).toContain('Everyone is hidden');
  });

  it('can be read with its day, and not changed', async () => {
    const page = await open('/log/r2', { ratings: both() });
    for (const text of ['Sam', 'North end, Omaha', 'Size 9', 'Too big']) expect(page.get('shared-rating').textContent).toContain(text);
    expect(page.api.ratingDay).toHaveBeenCalledWith('r2');
    expect(page.get('marked-time').textContent).toBe('Surf 09:30');
    expect(page.all('save-rating')).toHaveLength(0);
    expect(page.all('delete-rating')).toHaveLength(0);
    expect(page.api.conditions).not.toHaveBeenCalled();
  });
});

describe('the log', () => {
  it('shows each rating with its place, scores and corrected conditions', async () => {
    const page = await open('/log', { ratings: jest.fn().mockResolvedValue([aRating({ corrections: { swellHeightM: 1.2 }, note: 'Glassy' })]) });
    const card = page.get('rating').textContent;
    for (const text of ['North end, Omaha', 'Size 5: perfect size', 'Breaking 4: good, a little soft', '1.2 m from NE (45°)', 'Glassy', 'not available']) expect(card).toContain(text);
  });

  it('colours each score by its side of perfect', async () => {
    const page = await open('/log', { ratings: jest.fn().mockResolvedValue([aRating({ size: 3, breaking: 9 }), aRating({ id: 'r2', size: 7, breaking: 6 })]) });
    const shown = (id: string) => page.all(id).map((el) => [el.textContent, /side-\w+/.exec(el.className)?.[0]]);
    expect(shown('size')).toEqual([
      ['Size 3: too small', 'side-under'],
      ['Size 7: too big', 'side-over'],
    ]);
    expect(shown('breaking')).toEqual([
      ['Breaking 9: dumping in the shallows', 'side-over'],
      ['Breaking 6: good, a little steep', 'side-good'],
    ]);
  });
});

describe('surfs not yet answered', () => {
  const mine = [aRating({ id: 'old', at, worthTrip: undefined }), aRating({ id: 'done', at, worthTrip: 5 })];
  const sams = { ...aRating({ id: 'sams', at, worthTrip: undefined }), by: { id: 'm2', name: 'Sam' } };
  const links = (page: Awaited<ReturnType<typeof open>>) => page.all('rating-link').map((a) => a.getAttribute('href'));

  beforeEach(() => localStorage.clear());

  it('says on each surf how much it was worth the trip, or that it does not say', async () => {
    const page = await open('/log', { ratings: jest.fn().mockResolvedValue(mine) });
    expect(page.all('worth-trip').map((el) => el.textContent)).toEqual(['Not answered: was it worth the trip?', 'Absolutely worth the trip (5 of 5)']);
  });

  it("lists only the person's own, and stays so on the way back from answering one", async () => {
    const ratings = jest.fn().mockResolvedValue([...mine, sams]);
    const page = await open('/log', { ratings });
    expect(page.get('unanswered-toggle').textContent.trim()).toBe('No answer yet (1)');
    await page.click('unanswered-toggle');
    expect(links(page)).toEqual(['/log/old']);
    expect(page.all('person')).toHaveLength(0);

    await page.click('rating-link');
    await page.click('worth-3');
    ratings.mockResolvedValue([aRating({ id: 'old', at, worthTrip: 3 }), mine[1], sams]);
    await page.click('save-rating');
    expect(address()).toBe('/log');
    expect(page.text()).toContain('All your surfs are answered.');
    await page.click('unanswered-toggle');
    expect(links(page)).toHaveLength(3);
    expect(page.all('unanswered-toggle')).toHaveLength(0);
  });

  it('is not offered when every surf of their own is answered', async () => {
    const page = await open('/log', { ratings: jest.fn().mockResolvedValue([mine[1], sams]) });
    expect(page.all('unanswered-toggle')).toHaveLength(0);
  });
});
