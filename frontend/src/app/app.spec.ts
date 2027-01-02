import { BreakpointObserver } from '@angular/cdk/layout';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { App } from './app';
import { Auth } from './core/auth/auth';
import { Setup } from './core/setup/setup';
import { AppUpdates } from './core/updates/app-updates';

function render(signedIn: boolean, wide = false) {
  const auth = { isAuthenticated: signal(signedIn), user: signal({ userId: 'u1', email: 'sam@example.com' }), logout: jest.fn(() => true) };
  const setup = { pending: signal(false) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Auth, useValue: auth },
      { provide: Setup, useValue: setup },
      { provide: BreakpointObserver, useValue: { observe: () => of({ matches: wide }) } },
    ],
  });
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const ids = () => [...el.querySelectorAll('nav [data-testid]')].map((e) => e.getAttribute('data-testid'));
  const get = (testId: string) => el.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
  const goTo = async (url: string) => {
    TestBed.inject(Router).resetConfig([{ path: '**', children: [] }]);
    await TestBed.inject(Router).navigateByUrl(url);
    fixture.detectChanges();
  };
  return { auth, setup, fixture, el, ids, get, goTo };
}

describe('App shell', () => {
  it('has the four places and More as tabs on a phone, and no button at the top', () => {
    const { el, ids, get } = render(true);
    expect(ids()).toEqual(['nav-best', 'nav-check', 'nav-log', 'nav-places', 'nav-more']);
    expect(get('nav-places').getAttribute('href')).toBe('/places');
    expect(get('nav-more').getAttribute('href')).toBe('/more');
    expect(el.querySelector('header')).toBeNull();
  });

  it('has a sidebar on a wide screen, with the More items at the bottom', () => {
    const { auth, ids, get } = render(true, true);
    expect(ids()).toEqual(['nav-best', 'nav-check', 'nav-log', 'nav-places', 'nav-crew', 'nav-settings', 'nav-faq', 'sign-out', 'menu-email', 'menu-version']);
    expect(get('nav-settings').getAttribute('href')).toBe('/settings');
    expect(get('menu-email').textContent).toBe('sam@example.com');
    expect(get('menu-version').textContent).toBe('Version dev');
    get('sign-out').click();
    expect(auth.logout).toHaveBeenCalled();
  });

  it.each([
    ['/more', 'page'],
    ['/crew', 'true'],
    ['/settings', 'true'],
    ['/settings/assistants', 'true'],
    ['/settings?from=a', 'true'],
    ['/places', null],
    ['/faq', 'true'],
  ])('marks More on %s: %s', async (url, current) => {
    const { get, goTo } = render(true);
    await goTo(url);
    expect(get('nav-more').getAttribute('aria-current')).toBe(current);
    expect(get('nav-more').classList.contains('active')).toBe(current !== null);
  });

  it.each([
    [false, ['nav-more']],
    [true, ['nav-faq', 'sign-out', 'menu-email', 'menu-version']],
  ])('keeps only what works during the setup, wide: %s', async (wide, expected) => {
    const { ids, goTo } = render(true, wide);
    await goTo('/welcome');
    expect(ids()).toEqual(expected);
  });

  it('still hides the places on another page while the setup is waiting', async () => {
    const { setup, ids, goTo } = render(true);
    setup.pending.set(true);
    await goTo('/more');
    expect(ids()).toEqual(['nav-more']);
  });

  it('offers a new version to anyone, until they say later', () => {
    const offered = signal(true);
    const updates = { start: jest.fn(), offered, update: jest.fn(), later: () => offered.set(false) };
    TestBed.overrideProvider(AppUpdates, { useValue: updates });
    const { el, fixture } = render(false);
    expect(updates.start).toHaveBeenCalled();
    el.querySelector<HTMLButtonElement>('[data-testid="update-now"]')!.click();
    expect(updates.update).toHaveBeenCalled();
    el.querySelector<HTMLButtonElement>('[data-testid="update-later"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="update-bar"]')).toBeNull();
  });

  it.each([
    ['/', true],
    ['/?from=a', true],
    ['/#questions', true],
    ['/faq', false],
  ])('gives %s the wide layout: %s', async (url, wide) => {
    const { el, goTo } = render(false);
    await goTo(url);
    expect(el.querySelector('main')!.classList.contains('wide')).toBe(wide);
  });

  it.each([false, true])('shows a visitor no navigation, wide: %s', (wide) => {
    expect(render(false, wide).el.querySelector('nav')).toBeNull();
  });
});
