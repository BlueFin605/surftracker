import { createRemoteJWKSet, customFetch, errors, generateKeyPair } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { verifyAccessToken } from '../../src/mcp/auth';
import { ISSUER, OTHER_APP, RESOURCE, makeKeys, makeToken, type Keys, type TokenOptions } from './tokens';

let keys: Keys;
beforeAll(async () => {
  keys = await makeKeys();
});

const verify = (token: string) => verifyAccessToken(token, { issuer: ISSUER, resource: RESOURCE, jwks: keys.jwks });
const unsigned = [{ alg: 'none' }, { sub: 'u', iss: ISSUER, aud: RESOURCE, token_use: 'access', exp: 4102444800 }]
  .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
  .join('.');

describe('verifyAccessToken', () => {
  it('accepts a good token and returns who it is', async () => {
    expect(await verify(await makeToken(keys))).toEqual({
      ok: true,
      claims: { sub: 'user-1', clientId: 'https://assistant.example.com/client-metadata' },
    });
  });

  it('accepts an aud array of exactly this address', async () => {
    expect(await verify(await makeToken(keys, { claims: { aud: [RESOURCE] } }))).toMatchObject({ ok: true });
  });

  it.each<[string, string, TokenOptions]>([
    ['an expired token', 'expired', { expiresIn: Math.floor(Date.now() / 1000) - 600 }],
    ['the wrong issuer', 'wrong_issuer', { issuer: `${ISSUER}x` }],
    ['an id token', 'wrong_token_use', { claims: { token_use: 'id' } }],
    ['a web app token, which has no aud', 'missing_aud', { omit: ['aud'], claims: { client_id: 'web-client', scope: 'openid email' } }],
    ['a missing aud, even with client_id set to this address', 'missing_aud', { omit: ['aud'], claims: { client_id: RESOURCE } }],
    ["another app's token", 'wrong_audience', { claims: { aud: OTHER_APP } }],
    ['an aud with a trailing slash', 'wrong_audience', { claims: { aud: `${RESOURCE}/` } }],
    ['an aud naming a second app too', 'wrong_audience', { claims: { aud: [RESOURCE, OTHER_APP] } }],
    ['no sub', 'missing_sub', { omit: ['sub'] }],
  ])('refuses %s', async (_name, reason, options) => {
    expect(await verify(await makeToken(keys, options))).toEqual({ ok: false, reason });
  });

  it('refuses anything not signed by the pool with RS256', async () => {
    expect(await verify('not-a-jwt')).toEqual({ ok: false, reason: 'malformed' });
    expect(await verify(unsigned)).toMatchObject({ ok: false });
    const other = (await generateKeyPair('RS256')).privateKey;
    expect(await verify(await makeToken(keys, { key: other }))).toEqual({ ok: false, reason: 'bad_signature' });
    const hmac = await makeToken(keys, { alg: 'HS256', key: new TextEncoder().encode('0123456789abcdef0123456789abcdef') });
    expect(await verify(hmac)).toEqual({ ok: false, reason: 'bad_algorithm' });
  });

  it('throws when the keys cannot be fetched, instead of calling a good token bad', async () => {
    const token = await makeToken(keys);
    const unavailable = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`), {
      [customFetch]: async () => new Response('', { status: 503 }),
    });
    for (const jwks of [unavailable, () => Promise.reject(new errors.JWKSTimeout())]) {
      await expect(verifyAccessToken(token, { issuer: ISSUER, resource: RESOURCE, jwks })).rejects.toThrow();
    }
  });
});
