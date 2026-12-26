import { TestBed } from '@angular/core/testing';
import { Setup } from '../../core/setup/setup';
import { aLocation, openPage } from '../../testing/page';
import { Welcome } from './welcome';

const finish = jest.fn();

function open(api: object) {
  finish.mockClear();
  TestBed.overrideProvider(Setup, { useValue: { finish } });
  return openPage([{ path: 'welcome', component: Welcome }], '/welcome', {
    saveProfile: jest.fn((profile: object) => Promise.resolve(profile)),
    profile: jest.fn().mockResolvedValue({ forecastSites: [] }),
    locations: jest.fn().mockResolvedValue([]),
    ...api,
  });
}

describe('Welcome', () => {
  it('saves the chosen level, then the first place', async () => {
    const saveProfile = jest.fn().mockResolvedValue({});
    const addLocation = jest.fn().mockResolvedValue({ id: 'l1' });
    const page = await open({ saveProfile, addLocation });
    await page.click('level-learner');
    await page.click('save-level');
    expect(saveProfile).toHaveBeenCalledWith({ minSwellM: 0.5, maxSwellM: 1 });
    expect(finish).toHaveBeenCalled();
    await page.fill('location-name', 'Omaha');
    await page.fill('pin-lat', '-36.34');
    await page.fill('pin-lon', '174.8');
    await page.fill('facing-point', '45');
    await page.click('save-location');
    expect(addLocation).toHaveBeenCalledWith({ name: 'Omaha', lat: -36.34, lon: 174.8, facingDeg: 45 });
    expect(page.text()).toContain('You are ready');
    expect(page.all('add-first-place')).toHaveLength(0);
  });

  it('takes numbers of their own, and refuses a range that is upside down', async () => {
    const saveProfile = jest.fn().mockResolvedValue({});
    const page = await open({ saveProfile });
    await page.click('level-own');
    await page.fill('min-swell', '2');
    await page.click('save-level');
    expect(page.alert()).toBe('The biggest swell cannot be less than the smallest.');
    expect(saveProfile).not.toHaveBeenCalled();
    await page.fill('max-swell', '2.5');
    await page.click('save-level');
    expect(saveProfile).toHaveBeenCalledWith({ minSwellM: 2, maxSwellM: 2.5 });
  });

  it('saves the usual range when skipped, so it is not asked again', async () => {
    const saveProfile = jest.fn().mockResolvedValue({});
    const page = await open({ saveProfile });
    await page.click('skip-level');
    expect(saveProfile).toHaveBeenCalledWith({ minSwellM: 0.7, maxSwellM: 1.5 });
    await page.click('skip-place');
    expect(page.get('add-first-place').getAttribute('href')).toBe('/places/new');
  });

  it('goes past the place for someone who has one', async () => {
    const page = await open({ locations: jest.fn().mockResolvedValue([aLocation()]) });
    await page.click('level-expert');
    await page.click('save-level');
    expect(page.text()).toContain('You are ready');
  });

  it('goes on to the place when it cannot tell whether there is one, keeping the level', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const saveProfile = jest.fn().mockResolvedValue({});
    const page = await open({ saveProfile, locations: jest.fn().mockRejectedValue(new Error('x')) });
    await page.click('level-expert');
    await page.click('save-level');
    expect(page.text()).toContain('Add your first place');
    expect(page.alert()).toBeUndefined();
    expect(saveProfile.mock.calls).toEqual([[{ minSwellM: 1.5, maxSwellM: 3 }]]);
    warn.mockRestore();
  });

  it('stays on a step that could not be saved, and says so', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await open({ saveProfile: jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue({}), addLocation: jest.fn().mockRejectedValue(new Error('x')) });
    await page.click('skip-level');
    expect(page.alert()).toContain('Something went wrong');
    expect(finish).not.toHaveBeenCalled();
    await page.click('skip-level');
    expect(page.alert()).toBeUndefined();
    await page.fill('location-name', 'Omaha');
    await page.fill('pin-lat', '-36.34');
    await page.fill('pin-lon', '174.8');
    await page.click('save-location');
    expect(page.alert()).toContain('Something went wrong');
    expect(page.get<HTMLInputElement>('location-name').value).toBe('Omaha');
    log.mockRestore();
  });
});
