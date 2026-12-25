import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { Auth } from './core/auth/auth';

function render(signedIn: boolean) {
  const auth = { isAuthenticated: signal(signedIn), logout: jest.fn(() => true) };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Auth, useValue: auth }] });
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  return { auth, el: fixture.nativeElement as HTMLElement };
}

describe('App shell', () => {
  it('shows the tabs and sign-out to a signed-in person', () => {
    const { auth, el } = render(true);
    expect(el.querySelector('[data-testid="nav-places"]')?.getAttribute('href')).toBe('/places');
    expect(el.querySelector('[data-testid="nav-profile"]')?.getAttribute('href')).toBe('/profile');
    el.querySelector<HTMLButtonElement>('[data-testid="sign-out"]')!.click();
    expect(auth.logout).toHaveBeenCalled();
  });

  it('shows neither to a visitor', () => {
    expect(render(false).el.querySelector('nav, header')).toBeNull();
  });
});
