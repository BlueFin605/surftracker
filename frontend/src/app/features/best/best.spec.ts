import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { DEFAULT_PROFILE, type BestEntry } from '@surftracker/surf-core';
import { addDays, toLocalDate } from '../../shared/local-time';
import { lookupText } from '../../shared/lookup-text';
import { aLocation, openPage } from '../../testing/page';
import { Best } from './best';

const CONDITIONS = { swellHeightM: 0.9, swellDirectionDeg: 45, swellPeriodS: 11, tideStage: 'high', tideRising: true } as const;
const open = (url: string, api: object) => openPage([{ path: 'best', component: Best }], url, { locations: jest.fn().mockResolvedValue([]), ...api });

describe('Best (FR7)', () => {
  const entry = (over: Partial<BestEntry>): BestEntry => ({
    spotId: 's1',
    spotName: 'North end',
    lat: -36.34,
    lon: 174.79,
    locationId: 'l1',
    locationName: 'Omaha',
    status: 'ok',
    source: 'none',
    ratingCount: 0,
    ...over,
  });
  const hour = { at: '2026-12-26T20:00:00.000Z', localHour: 9, conditions: CONDITIONS };

  it('lists each place once, by its best spot, and opens one to show its spots', async () => {
    const best = jest.fn().mockResolvedValue({
      date: '',
      profile: DEFAULT_PROFILE,
      entries: [
        entry({ source: 'ratings', ratingCount: 3, score: 4.5, best: hour }),
        entry({ spotId: 's3', spotName: 'The bar', locationId: 'l2', locationName: 'Piha', source: 'forecast', score: 4, best: { ...hour, localHour: 7 } }),
        entry({ spotId: 's2', spotName: 'South end', source: 'forecast', score: 3, best: { ...hour, localHour: 15 } }),
      ],
    });
    const page = await open('/best', { best });
    const places = page.all('best-place').map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim());
    expect(places).toEqual(['1. Omaha4.5 / 5 Best at 09:00, 2 spots', '2. Piha4.0 / 5 Best at 07:00, 1 spot']);

    const [omaha, piha] = page.all('best-entry').map((e) => e.querySelector('details'));
    expect([omaha?.open, piha?.open]).toEqual([false, false]);
    await page.click('best-place');
    expect([omaha?.open, piha?.open]).toEqual([true, false]);
    const spots = [...(omaha?.querySelectorAll('[data-testid="best-spot"]') ?? [])].map((e) => e.textContent);
    expect(spots).toHaveLength(2);
    for (const text of ['North end', '4.5 / 5', 'From your ratings (3)', 'Best at 09:00']) expect(spots[0]).toContain(text);
    for (const text of ['South end', '3.0 / 5', 'From the forecast', 'Best at 15:00']) expect(spots[1]).toContain(text);
  });

  it('asks for the chosen date, and links a spot to its whole day', async () => {
    const best = jest.fn().mockResolvedValue({
      date: '',
      profile: DEFAULT_PROFILE,
      entries: [entry({ source: 'forecast', score: 4.5, best: hour })],
    });
    const page = await open('/best', { best });
    const today = toLocalDate(new Date().toISOString());
    expect(best).toHaveBeenLastCalledWith(today);
    expect(page.get('score-note').textContent).toContain('0.7 to 1.5 m of swell (intermediate)');

    await page.click('best-tomorrow');
    expect(best).toHaveBeenLastCalledWith(addDays(today, 1));
    await page.click('best-check');
    expect(TestBed.inject(Router).url).toBe(`/check?locationId=l1&date=${addDays(today, 1)}&hour=9&view=day`);
  });

  it('opens each spot in Google Maps, even with no conditions to show', async () => {
    const entries = [entry({ source: 'forecast', score: 4, best: hour }), entry({ spotId: 's2', lat: -36.35, lon: 174.78, status: 'unavailable' })];
    const page = await open('/best', { best: jest.fn().mockResolvedValue({ date: '', profile: DEFAULT_PROFILE, entries }) });
    expect(page.all('best-check')).toHaveLength(1);
    expect(page.all('open-in-maps').map((a) => a.getAttribute('href')?.split('query=')[1])).toEqual(['-36.34%2C174.79', '-36.35%2C174.78']);
  });

  it("shows each place's own links on its tile, without opening it", async () => {
    const entries = [entry({}), entry({ spotId: 's2', spotName: 'South end' }), entry({ spotId: 's3', locationId: 'l2', locationName: 'Piha' })];
    const locations = [
      aLocation({ id: 'l2', name: 'Piha' }),
      aLocation({ forecastLinks: [{ site: 'Windguru', url: 'https://example.com/omaha' }], surfcams: [{ name: 'North end', url: 'https://example.com/cam' }] }),
    ];
    const page = await open('/best', {
      best: jest.fn().mockResolvedValue({ date: '', profile: DEFAULT_PROFILE, entries }),
      locations: jest.fn().mockResolvedValue(locations),
    });
    const [omaha, piha] = page.all('best-entry');
    const links = [...omaha.querySelectorAll('[data-testid="forecast-link"], [data-testid="surfcam-link"]')];
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Windguru', 'https://example.com/omaha'],
      ['Surfcam: North end', 'https://example.com/cam'],
    ]);
    expect(links.every((a) => a.closest('details') === null)).toBe(true); // Inside, they would be hidden until it is opened.
    expect(piha.querySelector('app-site-links')?.textContent?.trim() ?? '').toBe('');
    expect(piha.querySelector('app-site-links p')).toBeNull(); // No gap where links would be.
  });

  it('still ranks the places when their links could not be loaded', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const page = await open('/best', {
      best: jest.fn().mockResolvedValue({ date: '', profile: DEFAULT_PROFILE, entries: [entry({})] }),
      locations: jest.fn().mockRejectedValue(new Error('x')),
    });
    expect(page.all('best-place')).toHaveLength(1);
    expect(page.get('links-problem').textContent).toContain('could not be loaded');
    warn.mockRestore();
  });

  it('says on the place itself when its conditions could not be looked up', async () => {
    const page = await open('/best', { best: jest.fn().mockResolvedValue({ date: '', profile: DEFAULT_PROFILE, entries: [entry({ status: 'unavailable' })] }) });
    expect(page.get('best-place').textContent).toContain(lookupText('unavailable'));
    expect(page.get('best-place').textContent).not.toContain('/ 5');
  });

  it("says so when today's daylight is over", async () => {
    const page = await open('/best', { best: jest.fn().mockResolvedValue({ date: '', profile: DEFAULT_PROFILE, entries: [entry({ daylightOver: true })] }) });
    expect(page.get('daylight-over').textContent).toContain('no daylight left today');
    expect(page.get('best-source').textContent).toBe('No daylight left today');
  });

  it('says when a date is beyond the forecast, and shows a failed request', async () => {
    const best = jest.fn().mockResolvedValueOnce({ date: '', profile: DEFAULT_PROFILE, entries: [entry({ status: 'beyond_forecast' })] }).mockRejectedValue(new Error('x'));
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await open('/best', { best });
    expect(page.get('lookup-message').textContent).toContain('further ahead');
    expect(page.get('best-source').textContent).toBe('No forecast');
    await page.click('best-tomorrow');
    expect(page.alert()).toContain('Something went wrong');
    log.mockRestore();
  });
});
