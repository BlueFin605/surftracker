import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { DEFAULT_PROFILE, type BestEntry } from '@surftracker/surf-core';
import { addDays, toLocalDate } from '../../shared/local-time';
import { openPage } from '../../testing/page';
import { Best } from './best';

const CONDITIONS = { swellHeightM: 0.9, swellDirectionDeg: 45, swellPeriodS: 11, tideStage: 'high', tideRising: true } as const;
const open = (url: string, api: object) => openPage([{ path: 'best', component: Best }], url, api);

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
      profile: DEFAULT_PROFILE,
      entries: [entry({ source: 'ratings', ratingCount: 3, score: 4.5, best: hour }), entry({ spotId: 's2', spotName: 'South end', source: 'forecast', score: 3, best: hour })],
    });
    const page = await open('/best', { best });
    const today = toLocalDate(new Date().toISOString());
    expect(best).toHaveBeenLastCalledWith(today);
    expect(page.all('best-source').map((e) => e.textContent)).toEqual(['From your ratings (3)', 'From the forecast']);
    const [first] = page.all('best-entry');
    for (const text of ['1. North end, Omaha', '4.5 / 5', 'Best at 09:00']) expect(first.textContent).toContain(text);

    expect(page.get('score-note').textContent).toContain('0.7 to 1.5 m of swell (intermediate)');

    await page.click('best-tomorrow');
    expect(best).toHaveBeenLastCalledWith(addDays(today, 1));
    await page.click('best-check');
    expect(TestBed.inject(Router).url).toBe(`/check?locationId=l1&date=${addDays(today, 1)}&hour=9&view=day`);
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
