import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';
import { Auth } from './core/auth/auth';
import { AppUpdates } from './core/updates/app-updates';

function render(signedIn: boolean) {
  const auth = { isAuthenticated: signal(signedIn), user: signal({ userId: 'u1', email: 'sam@example.com' }), logout: jest.fn(() => true) };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Auth, useValue: auth }] });
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  return { auth, fixture, el: fixture.nativeElement as HTMLElement };
}

describe('App shell', () => {
  it('shows the tabs to a signed-in person', () => {
    const { auth, el } = render(true);
    expect(el.querySelector('[data-testid="nav-places"]')?.getAttribute('href')).toBe('/places');
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('has preferences, the crew, AI assistants, the version and sign-out under the account button', () => {
    const { auth, el, fixture } = render(true);
    const button = el.querySelector<HTMLButtonElement>('[data-testid="account-menu"]')!;
    expect(button.textContent.trim()).toBe('S');
    button.click();
    fixture.detectChanges();
    const item = (testId: string) => document.querySelector<HTMLElement>(`.mat-mdc-menu-panel [data-testid="${testId}"]`)!;
    expect(item('menu-email').textContent).toBe('sam@example.com');
    expect(item('nav-profile').getAttribute('href')).toBe('/profile');
    expect(item('nav-crew').getAttribute('href')).toBe('/crew');
    expect(item('nav-assistants').getAttribute('href')).toBe('/assistants');
    expect(item('nav-faq').getAttribute('href')).toBe('/faq');
    expect(item('menu-version').textContent).toBe('Version dev');
    item('sign-out').click();
    expect(auth.logout).toHaveBeenCalled();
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
    const { fixture, el } = render(false);
    TestBed.inject(Router).resetConfig([{ path: '**', children: [] }]);
    await TestBed.inject(Router).navigateByUrl(url);
    fixture.detectChanges();
    expect(el.querySelector('main')!.classList.contains('wide')).toBe(wide);
  });

  it('shows neither to a visitor', () => {
    expect(render(false).el.querySelector('nav, header')).toBeNull();
  });
});
