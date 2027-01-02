import { BreakpointObserver } from '@angular/cdk/layout';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { Auth } from '../../core/auth/auth';
import { Setup } from '../../core/setup/setup';
import { openPage } from '../../testing/page';
import { MorePage } from './more';

async function open({ settingUp = false, wide = false, leaves = true } = {}) {
  const auth = { user: signal({ userId: 'u1', email: 'sam@example.com' }), logout: jest.fn(() => leaves) };
  TestBed.overrideProvider(Auth, { useValue: auth });
  TestBed.overrideProvider(Setup, { useValue: { pending: signal(settingUp) } });
  TestBed.overrideProvider(BreakpointObserver, { useValue: { observe: () => of({ matches: wide }) } });
  const page = await openPage([{ path: 'more', component: MorePage }], '/more', {});
  const ids = () => [...document.querySelectorAll('ul [data-testid], app-account-row [data-testid]')].map((e) => e.getAttribute('data-testid'));
  return { auth, page, ids };
}

describe('More', () => {
  it('lists the More items in order', async () => {
    const { page, ids } = await open();
    expect(ids()).toEqual(['nav-crew', 'nav-settings', 'nav-faq', 'sign-out', 'menu-email', 'menu-version']);
    expect(page.get('nav-crew').getAttribute('href')).toBe('/crew');
    expect(page.get('nav-settings').getAttribute('href')).toBe('/settings');
    expect(page.get('nav-faq').getAttribute('href')).toBe('/faq');
    expect(page.get('menu-email').textContent).toBe('sam@example.com');
    expect(page.get('menu-version').textContent).toBe('Version dev');
  });

  it('has only the FAQ and sign-out during the setup', async () => {
    const { ids } = await open({ settingUp: true });
    expect(ids()).toEqual(['nav-faq', 'sign-out', 'menu-email', 'menu-version']);
  });

  it('signs out, and shows the sign-in page when the browser stays', async () => {
    const { auth, page } = await open({ leaves: false });
    await page.click('sign-out');
    expect(auth.logout).toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/signin');
  });

  it('moves on from a wide screen, where the sidebar has it all', async () => {
    const { ids } = await open({ wide: true });
    expect(ids()).toEqual([]);
    expect(TestBed.inject(Router).url).toBe('/best');
  });
});
