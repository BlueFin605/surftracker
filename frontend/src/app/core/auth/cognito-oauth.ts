/** Sign-in through the Cognito Hosted UI: authorization code with PKCE. */
import { CognitoAccessToken, CognitoIdToken, CognitoRefreshToken, CognitoUserSession } from 'amazon-cognito-identity-js';
import { environment } from '../../../environments/environment';

const STATE_KEY = 'oauth_state';
const VERIFIER_KEY = 'oauth_code_verifier';

/** The Hosted UI address to send the person to. Keeps `state` and the PKCE verifier for the callback. */
export async function buildAuthorizeUrl(): Promise<string> {
  const { domain, clientId, redirectUri } = environment.cognito;
  const state = randomString(32);
  const verifier = randomString(64);
  sessionStorage.setItem(STATE_KEY, state);
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    state,
    scope: 'openid email profile',
    code_challenge_method: 'S256',
    code_challenge: await pkceChallenge(verifier),
  });
  return `https://${domain}/oauth2/authorize?${params.toString()}`;
}

/** Ends the Hosted UI session. `{origin}/` must be one of the login client's allowed sign-out addresses. */
export function buildLogoutUrl(origin: string = window.location.origin): string {
  const { domain, clientId } = environment.cognito;
  const params = new URLSearchParams({ client_id: clientId, logout_uri: `${origin}/` });
  return `https://${domain}/logout?${params.toString()}`;
}

/** Swaps the code from the callback for tokens, after checking it answers the sign-in this tab started. */
export async function exchangeCode(code: string, state: string): Promise<CognitoUserSession> {
  const savedState = sessionStorage.getItem(STATE_KEY);
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  if (!savedState || state !== savedState || !verifier) throw new Error('This sign-in link is out of date. Please try again.');
  sessionStorage.removeItem(STATE_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);

  const { domain, clientId, redirectUri } = environment.cognito;
  const response = await fetch(`https://${domain}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }).toString(),
  });
  if (!response.ok) throw new Error('Sign-in could not be completed. Please try again.');

  const tokens = (await response.json()) as { id_token?: string; access_token?: string; refresh_token?: string };
  if (!tokens.id_token || !tokens.access_token) throw new Error('Sign-in could not be completed. Please try again.');
  return new CognitoUserSession({
    IdToken: new CognitoIdToken({ IdToken: tokens.id_token }),
    AccessToken: new CognitoAccessToken({ AccessToken: tokens.access_token }),
    RefreshToken: new CognitoRefreshToken({ RefreshToken: tokens.refresh_token ?? '' }),
  });
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const text = String.fromCharCode(...new Uint8Array(digest));
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Random text from the 64 characters allowed in a PKCE verifier. 256 is a multiple of 64, so each is equally likely. */
function randomString(length: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) => chars.charAt(byte % chars.length)).join('');
}
