import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AppUpdates } from '../../core/updates/app-updates';
import { Auth } from '../../core/auth/auth';
import { openPage } from '../../testing/page';
import { SettingsPage } from './settings';

const open = (api: object) => {
  TestBed.overrideProvider(Auth, { useValue: { user: signal({ userId: 'u1', email: 'sam@example.com' }) } });
  return openPage([{ path: 'settings', component: SettingsPage }], '/settings', { assistantAccess: jest.fn().mockResolvedValue('off'), ...api });
};
const saved = () => jest.fn((profile: object) => Promise.resolve(profile));

describe('Settings', () => {
  const values = (page: Awaited<ReturnType<typeof open>>) => ['level', 'min-swell', 'max-swell'].map((id) => page.get<HTMLInputElement>(id).value);

  it('shows the saved range and the level it belongs to', async () => {
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 1, maxSwellM: 2, forecastSites: [] }) });
    expect(values(page)).toEqual(['Advanced', '1', '2']);
  });

  it('fills in the range for a level, and saves it', async () => {
    const saveProfile = saved();
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.7, maxSwellM: 1.5, forecastSites: [] }), saveProfile });
    await page.fill('level', 'Learner');
    expect(values(page)).toEqual(['Learner', '0.5', '1']);
    await page.click('save-profile');
    expect(saveProfile).toHaveBeenCalledWith({ minSwellM: 0.5, maxSwellM: 1 });
    expect(page.get('saved').textContent).toContain('Saved');
  });

  it('shows Custom once a number is changed, and the level again when it matches', async () => {
    const saveProfile = saved();
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1, forecastSites: [] }), saveProfile });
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
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1, forecastSites: [] }), saveProfile });
    await page.click('save-profile');
    await page.fill('max-swell', '1.4');
    finish();
    await page.settle();
    expect(page.all('saved')).toHaveLength(0);
  });

  it('refuses a range that is upside down or not a number, without saving', async () => {
    const saveProfile = saved();
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1, forecastSites: [] }), saveProfile });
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

  it('adds and removes forecast sites, saving each change', async () => {
    const saveForecastSites = jest.fn((sites: string[]) => Promise.resolve(sites));
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1, forecastSites: ['Surfline', 'SwellMap'] }), saveForecastSites });
    const sites = () => page.all('site').map((site) => site.textContent);
    await page.fill('site-name', ' Windguru ');
    await page.click('add-site');
    expect(saveForecastSites).toHaveBeenLastCalledWith(['Surfline', 'SwellMap', 'Windguru']);
    expect(sites()).toEqual(['Surfline', 'SwellMap', 'Windguru']);
    expect(page.get<HTMLInputElement>('site-name').value).toBe('');
    await page.click('remove-site-0');
    expect(sites()).toEqual(['SwellMap', 'Windguru']);
  });

  it('saves one thing at a time, as two saves at once could undo each other', async () => {
    let finish = (): void => undefined;
    const saveForecastSites = jest.fn((sites: string[]) => new Promise<string[]>((resolve) => (finish = () => resolve(sites))));
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1, forecastSites: ['Surfline'] }), saveForecastSites });
    await page.click('remove-site-0');
    expect(page.get<HTMLButtonElement>('save-profile').disabled).toBe(true);
    finish();
    await page.settle();
    expect(page.get<HTMLButtonElement>('save-profile').disabled).toBe(false);
  });

  it('refuses a forecast site already there, and keeps the list and the name when a save fails', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const saveForecastSites = jest.fn().mockRejectedValue(new Error('x'));
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1, forecastSites: ['Surfline'] }), saveForecastSites });
    await page.fill('site-name', 'surfline');
    await page.click('add-site');
    expect(page.alert()).toBe('surfline is there more than once.');
    expect(saveForecastSites).not.toHaveBeenCalled();
    await page.fill('site-name', 'Windguru');
    await page.click('add-site');
    expect(page.alert()).toContain('Something went wrong');
    expect(page.all('site')).toHaveLength(1);
    expect(page.get<HTMLInputElement>('site-name').value).toBe('Windguru');
    log.mockRestore();
  });

  it('shows the version, and looks for a newer one', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ready = signal(false);
    const updates = { canCheck: true, ready, check: jest.fn().mockResolvedValue(false), update: jest.fn() };
    TestBed.overrideProvider(AppUpdates, { useValue: updates });
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1, forecastSites: [] }) });
    expect(page.get('app-version').textContent).toBe('Version dev, built just now');
    await page.click('check-for-updates');
    expect(page.get('update-check').textContent).toBe('You have the latest version.');
    updates.check.mockRejectedValue(new Error('offline'));
    await page.click('check-for-updates');
    expect(page.get('update-check').textContent).toContain('Could not check');
    ready.set(true);
    await page.settle();
    await page.click('update-from-settings');
    expect(updates.update).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('shows a failed save, and a failed load', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await open({ profile: jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1, forecastSites: [] }), saveProfile: jest.fn().mockRejectedValue(new Error('x')) });
    await page.click('save-profile');
    expect(page.alert()).toContain('Something went wrong');
    expect(page.all('saved')).toHaveLength(0);
    TestBed.resetTestingModule();
    const failed = await open({ profile: jest.fn().mockRejectedValue(new Error('x')) });
    expect(failed.alert()).toContain('Something went wrong');
    expect(failed.all('save-profile')).toHaveLength(0);
    log.mockRestore();
  });

  const range = () => jest.fn().mockResolvedValue({ minSwellM: 0.5, maxSwellM: 1, forecastSites: [] });

  it('has a section for each thing, and the email signed in with', async () => {
    const page = await open({ profile: range() });
    const headings = [...document.querySelectorAll('h2')].map((h) => h.textContent);
    expect(headings).toEqual(['Surf', 'AI assistants', 'Account', 'About']);
    expect(page.get('account-email').textContent).toBe('sam@example.com');
  });

  it.each([
    ['off', 'Off'],
    ['read', 'Read only'],
    ['change', 'Read and change'],
  ])('shows assistant access %s on the button that opens it', async (access, label) => {
    const page = await open({ profile: range(), assistantAccess: jest.fn().mockResolvedValue(access) });
    expect(page.get('open-assistants').textContent.trim()).toBe(`AI assistants: ${label}`);
    expect(page.get('open-assistants').getAttribute('href')).toBe('/settings/assistants');
  });

  it('still opens the AI assistants page when the access cannot be read', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const page = await open({ profile: range(), assistantAccess: jest.fn().mockRejectedValue(new Error('x')) });
    expect(page.get('open-assistants').textContent.trim()).toBe('AI assistants');
    expect(page.get('open-assistants').getAttribute('href')).toBe('/settings/assistants');
    expect(page.all('save-profile')).toHaveLength(1);
    warn.mockRestore();
  });
});
