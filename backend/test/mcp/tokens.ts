// Tokens signed with a throwaway key, shaped like the pool's.
import { SignJWT, exportJWK, generateKeyPair, type JWTVerifyGetKey } from 'jose';

export const ISSUER = 'https://cognito-idp.ap-southeast-2.amazonaws.com/ap-southeast-2_TEST';
export const RESOURCE = 'https://api.surftracker.example.com/mcp';
export const OTHER_APP = 'https://api.other.example.com/mcp';
export const SCOPE = `${RESOURCE}/access`;

export interface Keys {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  jwks: JWTVerifyGetKey;
}

export async function makeKeys(): Promise<Keys> {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  return { privateKey, publicKey, jwks: async () => publicKey };
}

export interface TokenOptions {
  claims?: Record<string, unknown>;
  omit?: string[];
  issuer?: string;
  expiresIn?: string | number;
  key?: CryptoKey | Uint8Array;
  alg?: string;
}

export async function makeToken(keys: Keys, opts: TokenOptions = {}): Promise<string> {
  const claims: Record<string, unknown> = {
    sub: 'user-1',
    token_use: 'access',
    client_id: 'https://assistant.example.com/client-metadata',
    scope: SCOPE,
    aud: RESOURCE,
    ...opts.claims,
  };
  for (const claim of opts.omit ?? []) delete claims[claim];
  return new SignJWT(claims)
    .setProtectedHeader({ alg: opts.alg ?? 'RS256', kid: 'k1' })
    .setIssuer(opts.issuer ?? ISSUER)
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '1h')
    .sign((opts.key ?? keys.privateKey) as CryptoKey);
}

export const jwkSet = async (keys: Keys) => ({ keys: [{ ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }] });
