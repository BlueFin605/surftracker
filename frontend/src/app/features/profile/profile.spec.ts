import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AppUpdates } from '../../core/updates/app-updates';
import { openPage } from '../../testing/page';
import { ProfilePage } from './profile';

const open = (api: object) => openPage([{ path: 'profile', component: ProfilePage }], '/profile', api);
const saved = () => jest.fn((profile: object) => Promise.resolve(profile));

describe('Profile', () => {
  const values = (page: Awaited<ReturnType<typeof open>>) => ['level', 'min-swell', 'max-swell'].map((id) => page.get<HTMLInputElement>(id).value);

  it('shows the saved range and the level it belongs to', async () => {
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 1, maxSwellM: 2 }) });
    expect(values(page)).toEqual(['Advanced', '1', '2']);
  });

  it('fills in the range for a level, and saves it', async () => {
    const saveProfile = saved();
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.7, maxSwellM: 1.5 }), saveProfile });
    await page.fill('level', 'Learner');
    expect(values(page)).toEqual(['Learner', '0.5', '1']);
    await page.click('save-profile');
    expect(saveProfile).toHaveBeenCalledWith({ minSwellM: 0.5, maxSwellM: 1 });
    expect(page.get('saved').textContent).toContain('Saved');
  });

  it('shows Custom once a number is changed, and the level again when it matches', async () => {
    const saveProfile = saved();
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1 }), saveProfile });
    await page.fill('max-swell', '1.2');
    expect(values(page)).toEqual(['', '0.5', '1.2']);
    await page.click('save-profile');
    expect(saveProfile).toHaveBeenCalledWith({ minSwellM: 0.5, maxSwellM: 1.2 });
    await page.fill('max-swell', '1');
    expect(values(page)[0]).toBe('Learner');
    expect(page.all('saved')).toHaveLength(0); // Changed since it was saved.
  });

  it('does not say saved beside a number changed while it was saving', async () => {
    let finish = (): void => undefined;
    const saveProfile = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1 }), saveProfile });
    await page.click('save-profile');
    await page.fill('max-swell', '1.4');
    finish();
    await page.settle();
    expect(page.all('saved')).toHaveLength(0);
  });

  it('refuses a range that is upside down or not a number, without saving', async () => {
    const saveProfile = saved();
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1 }), saveProfile });
    await page.fill('min-swell', '2');
    await page.click('save-profile');
    expect(page.alert()).toBe('The biggest swell cannot be less than the smallest.');
    await page.fill('level', 'Learner');
    expect(page.alert()).toBeUndefined(); // It no longer applies.
    await page.fill('min-swell', 'small');
    await page.click('save-profile');
    expect(page.alert()).toContain('The smallest swell must be a number');
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it('shows the version, and looks for a newer one', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ready = signal(false);
    const updates = { canCheck: true, ready, check: jest.fn().mockResolvedValue(false), update: jest.fn() };
    TestBed.overrideProvider(AppUpdates, { useValue: updates });
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1 }) });
    expect(page.get('app-version').textContent).toBe('Version dev, built just now');
    await page.click('check-for-updates');
    expect(page.get('update-check').textContent).toBe('You have the latest version.');
    updates.check.mockRejectedValue(new Error('offline'));
    await page.click('check-for-updates');
    expect(page.get('update-check').textContent).toContain('Could not check');
    ready.set(true);
    await page.settle();
    await page.click('update-from-profile');
    expect(updates.update).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('shows a failed save, and a failed load', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1 }), saveProfile: jest.fn().mockRejectedValue(new Error('x')) });
    await page.click('save-profile');
    expect(page.alert()).toContain('Something went wrong');
    expect(page.all('saved')).toHaveLength(0);
    TestBed.resetTestingModule();
    const failed = await open({ profile: jest.fn().mockRejectedValue(new Error('x')) });
    expect(failed.alert()).toContain('Something went wrong');
    expect(failed.all('save-profile')).toHaveLength(0);
    log.mockRestore();
  });
});
