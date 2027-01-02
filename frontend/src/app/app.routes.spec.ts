import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { routes } from './app.routes';
import { Auth } from './core/auth/auth';
import { Setup } from './core/setup/setup';

describe('Addresses', () => {
  beforeEach(() => {
    const auth = { isAuthenticated: signal(true), whenReady: () => Promise.resolve() };
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: Auth, useValue: auth }, { provide: Setup, useValue: { isNeeded: () => Promise.resolve(false) } }],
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
