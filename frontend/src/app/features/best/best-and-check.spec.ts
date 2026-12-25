import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { BestEntry, LocationCheck } from '@surftracker/surf-core';
import { addDays, fromLocalInput, toLocalDate } from '../../shared/local-time';
import { aLocation, aRating, aSpot, openPage } from '../../testing/page';
import { Check } from '../check/check';
import { Best } from './best';

const CONDITIONS = { swellHeightM: 0.9, swellDirectionDeg: 45, swellPeriodS: 11, tideStage: 'high', tideRising: true } as const;
const open = (url: string, api: object) =>
  openPage(
    [
      { path: 'best', component: Best },
      { path: 'check', component: Check },
    ],
    url,
    { locations: jest.fn().mockResolvedValue([aLocation()]), ...api },
  );

describe('Check (FR6)', () => {
  const checked = (over: Partial<LocationCheck['spots'][number]> = {}) =>
    jest.fn().mockResolvedValue({
      location: aLocation(),
      at: '',
      spots: [{ spot: aSpot(), status: 'ok', conditions: CONDITIONS, ratings: [{ ...aRating(), similar: true }, { ...aRating({ id: 'r2' }), similar: false }], ...over }],
    });

  it('shows conditions and past ratings per spot, marking the similar ones', async () => {
    const check = checked();
    const page = await open('/check?locationId=l1&at=2026-12-27T20:00:00Z', { check });
    expect(check).toHaveBeenLastCalledWith('l1', '2026-12-27T20:00:00.000Z');
    expect(page.get('conditions').textContent).toMatch(/0.9 m from NE \(45°\).*11 s.*not available.*high rising/);
    expect(page.all('past-rating').map((r) => r.textContent.includes('Similar conditions'))).toEqual([true, false]);
    expect(page.get('data-credit').textContent).toContain('Open-Meteo.com');

    await page.fill('check-when', '2026-12-28T07:00');
    expect(check).toHaveBeenLastCalledWith('l1', fromLocalInput('2026-12-28T07:00'));
  });

  it('says when the date is beyond the forecast and still shows past ratings (FR6.3)', async () => {
    const page = await open('/check?locationId=l1', { check: checked({ status: 'beyond_forecast', conditions: {} }) });
    expect(page.get('lookup-message').textContent).toContain('further ahead than the swell forecast reaches');
    expect(page.all('past-rating')).toHaveLength(2);
  });
});

describe('Best (FR7)', () => {
  const entry = (over: Partial<BestEntry>): BestEntry => ({
    spotId: 's1',
    spotName: 'North end',
    locationId: 'l1',
    locationName: 'Omaha',
    status: 'ok',
    source: 'none',
    ratingCount: 0,
    ...over,
  });
  const hour = { at: '2026-12-26T20:00:00.000Z', localHour: 9, conditions: CONDITIONS };

  it('lists spots in order with the score, the best time and where the score came from', async () => {
    const best = jest.fn().mockResolvedValue({
      date: '',
      entries: [entry({ source: 'ratings', ratingCount: 3, score: 4.5, best: hour }), entry({ spotId: 's2', spotName: 'South end', source: 'forecast', score: 3, best: hour })],
    });
    const page = await open('/best', { best });
    const today = toLocalDate(new Date().toISOString());
    expect(best).toHaveBeenLastCalledWith(today);
    expect(page.all('best-source').map((e) => e.textContent)).toEqual(['From your ratings (3)', 'From the forecast']);
    const [first] = page.all('best-entry');
    for (const text of ['1. North end, Omaha', '4.5 / 5', 'Best at 09:00']) expect(first.textContent).toContain(text);

    await page.click('best-tomorrow');
    expect(best).toHaveBeenLastCalledWith(addDays(today, 1));
    await page.click('best-check');
    expect(TestBed.inject(Router).url).toBe('/check?locationId=l1&at=2026-12-26T20:00:00.000Z');
  });

  it('says when a date is beyond the forecast, and shows a failed request', async () => {
    const best = jest.fn().mockResolvedValueOnce({ date: '', entries: [entry({ status: 'beyond_forecast' })] }).mockRejectedValue(new Error('x'));
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await open('/best', { best });
    expect(page.get('lookup-message').textContent).toContain('further ahead');
    expect(page.get('best-source').textContent).toBe('No forecast');
    await page.click('best-tomorrow');
    expect(page.alert()).toContain('Something went wrong');
    log.mockRestore();
  });
});
