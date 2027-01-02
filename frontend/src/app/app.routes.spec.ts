import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { routes } from './app.routes';
import { ApiClient } from './core/api/api-client';
import { Auth } from './core/auth/auth';
import { Setup } from './core/setup/setup';

describe('Addresses', () => {
  beforeEach(() => {
    const auth = { isAuthenticated: signal(true), whenReady: () => Promise.resolve() };
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: Auth, useValue: auth }, { provide: Setup, useValue: { pending: signal(false), isNeeded: () => Promise.resolve(false) } }],
    });
  });

  it.each([
    ['/profile', '/settings'],
    ['/assistants', '/settings/assistants'],
    ['/settings', '/settings'],
    ['/more', '/more'],
  ])('takes %s to %s', async (from, to) => {
    await TestBed.inject(Router).navigateByUrl(from);
    expect(TestBed.inject(Router).url).toBe(to);
  });
});

describe('A direct load by a new person', () => {
  function start(profile: jest.Mock) {
    localStorage.clear();
    const auth = { isAuthenticated: signal(true), whenReady: () => Promise.resolve(), user: signal({ userId: 'u1' }) };
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: Auth, useValue: auth }, { provide: ApiClient, useValue: { profile } }] });
    return { router: TestBed.inject(Router), setup: TestBed.inject(Setup) };
  }

  it.each(['/faq', '/join/abc', '/more'])('of %s finds out that the setup is waiting, and stays there', async (url) => {
    const profile = jest.fn().mockResolvedValue({ isSaved: false });
    const { router, setup } = start(profile);
    await router.navigateByUrl(url);
    await new Promise((resolve) => setTimeout(resolve));
    expect(setup.pending()).toBe(true);
    expect(router.url).toBe(url);
    expect(profile).toHaveBeenCalledTimes(1);
  });

  it.each(['/faq', '/join/abc', '/more'])('of %s does not wait for the answer', async (url) => {
    const { router } = start(jest.fn(() => new Promise(() => undefined)));
    expect(await router.navigateByUrl(url)).toBe(true);
    expect(router.url).toBe(url);
  });
});
