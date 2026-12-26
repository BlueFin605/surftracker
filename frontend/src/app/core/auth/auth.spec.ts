import { createHash, webcrypto } from 'node:crypto';
import { TextEncoder } from 'node:util';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, UrlTree, type ActivatedRouteSnapshot, type RouterStateSnapshot } from '@angular/router';
import { environment } from '../../../environments/environment';
import { Auth, BROWSER_NAVIGATE } from './auth';
import { authGuard, authReady, landingGuard } from './auth-guards';
import { authInterceptor, isApiUrl } from './auth-interceptor';
import { USER_POOL } from './cognito-config';
import { exchangeCode } from './cognito-oauth';

const API = environment.apiBaseUrl;
const settings = { ...environment };

beforeAll(() => {
  // jsdom has neither.
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  Object.assign(globalThis, { TextEncoder });
});
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  environment.disableAuth = false;
});
afterEach(() => {
  Object.assign(environment, settings);
});

/** The real Auth service with no stored session, and a stand-in for the browser's address bar. */
function signedOutAuth() {
  const navigate = jest.fn<void, [string]>();
  TestBed.configureTestingModule({
    providers: [
      { provide: USER_POOL, useValue: { getCurrentUser: () => null } },
      { provide: BROWSER_NAVIGATE, useValue: navigate },
    ],
  });
  return { auth: TestBed.inject(Auth), navigate };
}

describe('sign-in (FR1.1)', () => {
  it('sends the person to the shared login page with a PKCE challenge', async () => {
    const { auth, navigate } = signedOutAuth();
    await auth.startSignIn();
    const url = new URL(navigate.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://auth.example.com/oauth2/authorize');
    expect(url.searchParams.get('state')).toBe(sessionStorage.getItem('oauth_state'));
    const verifier = sessionStorage.getItem('oauth_code_verifier')!;
    expect(verifier).toHaveLength(64);
    expect(url.searchParams.get('code_challenge')).toBe(createHash('sha256').update(verifier).digest('base64url'));
  });

  it('signs a local build in by itself, except after a sign-out', () => {
    environment.disableAuth = true;
    expect(signedOutAuth().auth.isAuthenticated()).toBe(true);
    TestBed.resetTestingModule();
    sessionStorage.setItem('surftracker.signedOut', '1');
    expect(signedOutAuth().auth.isAuthenticated()).toBe(false);
  });

  it('refuses a callback this tab did not start', async () => {
    await expect(exchangeCode('code', 'state')).rejects.toThrow('out of date');
    sessionStorage.setItem('oauth_state', 'mine');
    sessionStorage.setItem('oauth_code_verifier', 'v');
    await expect(exchangeCode('code', 'theirs')).rejects.toThrow('out of date');
  });

  it('ends the login page session on sign-out', () => {
    const { auth, navigate } = signedOutAuth();
    localStorage.setItem('idToken', 'secret');
    expect(auth.logout()).toBe(true);
    expect(localStorage.getItem('idToken')).toBeNull();
    expect(navigate.mock.calls[0][0]).toMatch(/^https:\/\/auth\.example\.com\/logout\?/);
    expect([auth.takeSignedOutFlag(), auth.takeSignedOutFlag()]).toEqual([true, false]);
  });

  it.each(['//evil.example', '/\\evil.example', 'https://evil.example', '/callback?code=x'])('never returns to %s', (url) => {
    const { auth } = signedOutAuth();
    auth.rememberReturnUrl(url);
    expect(auth.takeReturnUrl()).toBe('/best');
  });
});

describe('route guards (NFR1)', () => {
  const run = (guard: typeof authGuard, url = '/log/new?spotId=s1') =>
    TestBed.runInInjectionContext(() => guard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot)) as Promise<boolean | UrlTree>;

  it('send a visitor to sign in and remember where they were going', async () => {
    const { auth } = signedOutAuth();
    const result = await run(authGuard);
    expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe('/signin');
    expect(auth.takeReturnUrl()).toBe('/log/new?spotId=s1');
    expect(await run(landingGuard)).toBe(true);
  });

  it('open a public page only once it is known who is signed in', async () => {
    let becomeReady = (): void => undefined;
    const ready = new Promise<void>((resolve) => (becomeReady = resolve));
    TestBed.configureTestingModule({ providers: [{ provide: Auth, useValue: { whenReady: () => ready } }] });
    const opened = jest.fn();
    const result = run(authReady).then(opened);
    await new Promise((resolve) => setTimeout(resolve));
    expect(opened).not.toHaveBeenCalled();
    becomeReady();
    await result;
    expect(opened).toHaveBeenCalledWith(true);
  });

  it('let a signed-in person through, past the landing page', async () => {
    const { auth } = signedOutAuth();
    environment.disableAuth = true;
    await auth.startSignIn();
    expect(await run(authGuard)).toBe(true);
    expect(await run(landingGuard)).toBeInstanceOf(UrlTree);
  });
});

describe('API token (NFR1)', () => {
  function setup(refreshed: string | null) {
    const auth = { idToken: () => 'old', refreshIdToken: jest.fn().mockResolvedValue(refreshed), signOut: jest.fn(), rememberReturnUrl: jest.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: Auth, useValue: auth },
        { provide: Router, useValue: { url: '/best', navigate: jest.fn().mockResolvedValue(true) } },
      ],
    });
    return { auth, http: TestBed.inject(HttpClient), server: TestBed.inject(HttpTestingController) };
  }
  const refused = { status: 401, statusText: 'Unauthorized' };
  const tick = () => new Promise((resolve) => setTimeout(resolve));

  it('goes to the API and nowhere else', () => {
    const { http, server } = setup(null);
    http.get(`${API}/locations`).subscribe();
    http.get('https://tile.openstreetmap.org/1/1/1.png').subscribe();
    expect(server.expectOne(`${API}/locations`).request.headers.get('Authorization')).toBe('Bearer old');
    expect(server.expectOne('https://tile.openstreetmap.org/1/1/1.png').request.headers.has('Authorization')).toBe(false);
    expect(isApiUrl(`${API}.evil.example/locations`)).toBe(false);
  });

  it('is refreshed once after a 401', async () => {
    const { auth, http, server } = setup('new');
    const reply = jest.fn();
    http.get(`${API}/best`).subscribe(reply);
    server.expectOne(`${API}/best`).flush('', refused);
    await tick();
    const retry = server.expectOne(`${API}/best`);
    expect(retry.request.headers.get('Authorization')).toBe('Bearer new');
    retry.flush({ ok: 1 });
    expect(reply).toHaveBeenCalledWith({ ok: 1 });
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it('signs the person out when there is no session left', async () => {
    const { auth, http, server } = setup(null);
    const error = jest.fn();
    http.get(`${API}/best`).subscribe({ error });
    server.expectOne(`${API}/best`).flush('', refused);
    await tick();
    expect(auth.signOut).toHaveBeenCalled();
    expect(auth.rememberReturnUrl).toHaveBeenCalledWith('/best');
    expect(error).toHaveBeenCalled();
  });
});
