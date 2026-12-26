import { Injectable, InjectionToken, computed, inject, signal } from '@angular/core';
import { CognitoUser, type CognitoUserSession } from 'amazon-cognito-identity-js';
import { environment } from '../../../environments/environment';
import { USER_POOL } from './cognito-config';
import { buildAuthorizeUrl, buildLogoutUrl, exchangeCode } from './cognito-oauth';

export interface AuthUser {
  userId: string;
  email: string;
}

/** Where a person lands after signing in, when they were not heading anywhere else. */
export const HOME_URL = '/best';

const ID_TOKEN_KEY = 'idToken';
const RETURN_URL_KEY = 'auth_return_url';
const SIGNED_OUT_KEY = 'surftracker.signedOut';

/** Leaves the app for another address. Injectable, so tests can watch the Hosted UI redirects. */
export const BROWSER_NAVIGATE = new InjectionToken<(url: string) => void>('BROWSER_NAVIGATE', {
  providedIn: 'root',
  factory: () => (url: string) => window.location.assign(url),
});

const DEV_USER: AuthUser = { userId: 'local-dev-user', email: 'dev@example.com' };

const base64Url = (value: object): string => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Unsigned token for disableAuth builds. The local backend reads only its `sub`; the deployed API refuses it. */
export const devToken = (sub: string = DEV_USER.userId): string => `${base64Url({ alg: 'none', typ: 'JWT' })}.${base64Url({ sub })}.dev`;

@Injectable({ providedIn: 'root' })
export class Auth {
  private readonly userPool = inject(USER_POOL);
  private readonly navigate = inject(BROWSER_NAVIGATE);
  private readonly currentUser = signal<AuthUser | null>(null);
  private readonly ready = this.restoreSession();
  private refreshing: Promise<string | null> | null = null;

  readonly user = this.currentUser.asReadonly();
  readonly isAuthenticated = computed(() => this.currentUser() !== null);

  /** Resolves once a stored session has been restored, or found to be missing or expired. */
  whenReady(): Promise<void> {
    return this.ready;
  }

  private async restoreSession(): Promise<void> {
    if (environment.disableAuth) {
      // Stays signed out after a sign-out, as a real session would, so the public pages can be seen locally.
      if (sessionStorage.getItem(SIGNED_OUT_KEY) !== '1') this.signInForDevelopment();
      return;
    }
    const cognitoUser = this.userPool.getCurrentUser();
    if (!cognitoUser) return;
    try {
      this.useSession(await sessionOf(cognitoUser));
    } catch (err: unknown) {
      console.warn('The stored sign-in could not be restored', err);
      localStorage.removeItem(ID_TOKEN_KEY);
    }
  }

  private signInForDevelopment(): void {
    localStorage.setItem(ID_TOKEN_KEY, devToken());
    this.currentUser.set(DEV_USER);
  }

  private useSession(session: CognitoUserSession): void {
    const idToken = session.getIdToken();
    const { sub, email } = idToken.payload as { sub?: string; email?: string };
    localStorage.setItem(ID_TOKEN_KEY, idToken.getJwtToken());
    this.currentUser.set({ userId: sub ?? '', email: email ?? '' });
  }

  async startSignIn(): Promise<void> {
    if (environment.disableAuth) this.signInForDevelopment();
    else this.navigate(await buildAuthorizeUrl());
  }

  async completeSignIn(code: string, state: string): Promise<void> {
    const session = await exchangeCode(code, state);
    const payload = session.getIdToken().payload as Record<string, unknown>;
    const username = payload['cognito:username'] ?? payload['sub'];
    if (typeof username !== 'string') throw new Error('Sign-in could not be completed. Please try again.');
    // Stores the session, so it is still there after a reload.
    new CognitoUser({ Username: username, Pool: this.userPool }).setSignInUserSession(session);
    this.useSession(session);
  }

  /** Forgets the session on this device. Does not navigate. */
  signOut(): void {
    this.userPool.getCurrentUser()?.signOut();
    localStorage.removeItem(ID_TOKEN_KEY);
    sessionStorage.removeItem(RETURN_URL_KEY);
    this.currentUser.set(null);
  }

  /**
   * Sign-out asked for by the person. Also ends the Hosted UI session, whose cookie would otherwise sign them straight
   * back in. Returns true when the browser is leaving the app, false when the caller should show the sign-in page.
   */
  logout(): boolean {
    this.signOut();
    sessionStorage.setItem(SIGNED_OUT_KEY, '1');
    if (environment.disableAuth) return false;
    this.navigate(buildLogoutUrl());
    return true;
  }

  /** True once after a sign-out, so the sign-in page waits for a tap. */
  takeSignedOutFlag(): boolean {
    const signedOut = sessionStorage.getItem(SIGNED_OUT_KEY) === '1';
    sessionStorage.removeItem(SIGNED_OUT_KEY);
    return signedOut;
  }

  rememberReturnUrl(url: string): void {
    sessionStorage.setItem(RETURN_URL_KEY, url);
  }

  /** Where the person was heading before signing in. Only paths inside the app are accepted. */
  takeReturnUrl(): string {
    const url = sessionStorage.getItem(RETURN_URL_KEY);
    sessionStorage.removeItem(RETURN_URL_KEY);
    return url && /^\/(?![/\\]|callback|signin)/.test(url) ? url : HOME_URL;
  }

  idToken(): string | null {
    return localStorage.getItem(ID_TOKEN_KEY);
  }

  /** A fresh token, or null when there is no session left. Callers at the same moment share one refresh. */
  refreshIdToken(): Promise<string | null> {
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async refresh(): Promise<string | null> {
    if (environment.disableAuth) return this.idToken();
    const cognitoUser = this.userPool.getCurrentUser();
    if (!cognitoUser) return null;
    try {
      this.useSession(await sessionOf(cognitoUser));
      return this.idToken();
    } catch (err: unknown) {
      console.warn('The sign-in could not be refreshed', err);
      return null;
    }
  }
}

/** The stored session, refreshed by the Cognito library when it has expired. Rejects when it cannot be. */
function sessionOf(user: CognitoUser): Promise<CognitoUserSession> {
  return new Promise((resolve, reject) => {
    user.getSession((err: Error | null, session: CognitoUserSession | null) => {
      if (session?.isValid()) resolve(session);
      else reject(err ?? new Error('No valid session'));
    });
  });
}
