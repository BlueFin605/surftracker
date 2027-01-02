import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ApiClient } from '../api/api-client';
import { Auth } from '../auth/auth';
import { Setup, setupGuard, welcomeGuard } from './setup';

@Component({ template: '' })
class Page {}

const RANGE = { minSwellM: 0.7, maxSwellM: 1.5 };

function start(profile: jest.Mock, user: { userId: string } | null = { userId: 'u1' }) {
  TestBed.resetTestingModule();
  const auth = { whenReady: () => Promise.resolve(), isAuthenticated: signal(user !== null), user: signal(user) };
  TestBed.configureTestingModule({ providers: [
      provideRouter([
        { path: 'welcome', canActivate: [welcomeGuard], component: Page },
        { path: '**', canActivate: [setupGuard], component: Page },
      ]),
      { provide: ApiClient, useValue: { profile } },
      { provide: Auth, useValue: auth },
    ],
  });
  return TestBed.inject(Setup);
}

describe('Setup', () => {
  beforeEach(() => localStorage.clear());

  it('says the setup is waiting until it is done', async () => {
    const setup = start(jest.fn().mockResolvedValue({ ...RANGE, isSaved: false }));
    expect(setup.pending()).toBe(false);
    await setup.isNeeded();
    expect(setup.pending()).toBe(true);
    setup.finish();
    expect(setup.pending()).toBe(false);
  });

  it('is needed until the preferences are saved, and then never asked about again on this device', async () => {
    const profile = jest.fn().mockResolvedValue({ ...RANGE, isSaved: false });
    const setup = start(profile);
    expect(await setup.isNeeded()).toBe(true);
    expect(await setup.isNeeded()).toBe(true);
    setup.finish();
    expect(await setup.isNeeded()).toBe(false);
    expect(profile).toHaveBeenCalledTimes(2);
    expect(await start(profile, { userId: 'u2' }).isNeeded()).toBe(true); // Someone else on the same device.
  });

  it('is not needed by someone who saved theirs elsewhere', async () => {
    const profile = jest.fn().mockResolvedValue({ ...RANGE, isSaved: true });
    const setup = start(profile);
    expect([await setup.isNeeded(), await setup.isNeeded()]).toEqual([false, false]);
    expect(profile).toHaveBeenCalledTimes(1);
  });

  it('lets the app open when it cannot tell, and asks again next time', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const setup = start(jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue({ ...RANGE, isSaved: false }));
    expect(await setup.isNeeded()).toBe(false);
    expect(await setup.isNeeded()).toBe(true);
    warn.mockRestore();
  });

  it("lets the app open when the device's storage cannot be read", async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const read = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const needed = await start(jest.fn()).isNeeded();
    read.mockRestore();
    expect(needed).toBe(false);
    warn.mockRestore();
  });

  it('carries on when the device cannot remember it', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(() => start(jest.fn()).finish()).not.toThrow();
    write.mockRestore();
    warn.mockRestore();
  });

  it.each([
    [false, '/log', '/welcome'],
    [false, '/welcome', '/welcome'],
    [true, '/log', '/log'],
    [true, '/welcome', '/best'],
  ])('with preferences saved: %s, opening %s leads to %s', async (isSaved, from, to) => {
    start(jest.fn().mockResolvedValue({ ...RANGE, isSaved }));
    await RouterTestingHarness.create(from);
    expect(TestBed.inject(Router).url).toBe(to);
  });

  it('leaves a signed-out visitor to the sign-in check', async () => {
    const profile = jest.fn();
    expect(await start(profile, null).isNeeded()).toBe(false);
    expect(profile).not.toHaveBeenCalled();
  });
});
