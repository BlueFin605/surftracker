// The one place that decides whether a token may use the MCP server.
import { errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';

export interface VerifyOptions {
  /** Exact `iss` the token must carry (the user pool address). */
  issuer: string;
  /** This app's MCP address. The token's `aud` must equal it exactly. */
  resource: string;
  /** The pool's public keys. */
  jwks: JWTVerifyGetKey;
}

export interface Caller {
  sub: string;
  /** For the log only. For an assistant it is the assistant's own address, so it never decides anything. */
  clientId: string;
}

export type RefusalReason =
  | 'malformed'
  | 'expired'
  | 'bad_signature'
  | 'bad_algorithm'
  | 'wrong_issuer'
  | 'wrong_token_use'
  | 'missing_aud'
  | 'wrong_audience'
  | 'missing_sub'
  | 'invalid';

export type VerifyResult = { ok: true; claims: Caller } | { ok: false; reason: RefusalReason };

/** Throws when the pool's keys cannot be read: that says nothing about the token. */
export async function verifyAccessToken(token: string, opts: VerifyOptions): Promise<VerifyResult> {
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, opts.jwks, { issuer: opts.issuer, algorithms: ['RS256'], requiredClaims: ['exp', 'iss'] }));
  } catch (err) {
    return { ok: false, reason: reasonFor(err) };
  }

  if (payload['token_use'] !== 'access') return { ok: false, reason: 'wrong_token_use' };

  const aud = payload.aud;
  if (aud === undefined) return { ok: false, reason: 'missing_aud' };
  const single = Array.isArray(aud) && aud.length === 1 ? aud[0] : aud;
  if (single !== opts.resource) return { ok: false, reason: 'wrong_audience' };

  if (typeof payload.sub !== 'string' || payload.sub === '') return { ok: false, reason: 'missing_sub' };

  const clientId = typeof payload['client_id'] === 'string' ? payload['client_id'] : '';
  return { ok: true, claims: { sub: payload.sub, clientId } };
}

/** What is wrong with the token. Anything that is not the token's fault is thrown again. */
function reasonFor(err: unknown): RefusalReason {
  if (err instanceof errors.JWTExpired) return 'expired';
  if (err instanceof errors.JWTClaimValidationFailed) return err.claim === 'iss' ? 'wrong_issuer' : 'invalid';
  if (err instanceof errors.JOSEAlgNotAllowed) return 'bad_algorithm';
  if (err instanceof errors.JWSSignatureVerificationFailed || err instanceof errors.JWKSNoMatchingKey) return 'bad_signature';
  if (err instanceof errors.JWSInvalid || err instanceof errors.JWTInvalid) return 'malformed';
  if (err instanceof errors.JOSENotSupported || err instanceof errors.JWKSMultipleMatchingKeys) return 'invalid';
  throw err;
}
