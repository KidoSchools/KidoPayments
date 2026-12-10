import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { config } from '@/lib/config';
import type { GoogleProfile } from './users';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const OAUTH_COOKIE = 'kp_oauth';
/** Holds the refused email for a few minutes so the sign-in page can show it. */
export const BLOCKED_COOKIE = 'kp_blocked';

let jwks: JWTVerifyGetKey | null = null;
const googleKeys = () => (jwks ??= createRemoteJWKSet(new URL(JWKS_URL)));

/** Where Google sends the person back. Each address used must be listed on the OAuth client. */
export const redirectUri = (origin = config().APP_URL) => `${origin.replace(/\/$/, '')}/api/auth/callback/google`;

const b64url = (buf: Buffer) => buf.toString('base64url');

export function newOAuthState() {
  const state = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  return { state, verifier, challenge };
}

export function buildAuthUrl(state: string, challenge: string, origin?: string): string {
  const c = config();
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: c.GOOGLE_CLIENT_ID ?? '',
    redirect_uri: redirectUri(origin),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    hd: c.ALLOWED_EMAIL_DOMAIN,
    prompt: 'select_account',
  }).toString();
  return url.toString();
}

/** Exchanges the authorisation code and returns the verified profile from the ID token. */
export async function exchangeCode(
  code: string,
  verifier: string,
  deps: { fetchFn?: typeof fetch; keys?: JWTVerifyGetKey; origin?: string } = {},
): Promise<GoogleProfile> {
  const c = config();
  const res = await (deps.fetchFn ?? fetch)(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.GOOGLE_CLIENT_ID ?? '',
      client_secret: c.GOOGLE_CLIENT_SECRET ?? '',
      redirect_uri: redirectUri(deps.origin),
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
  const body = (await res.json()) as { id_token?: string };
  if (!body.id_token) throw new Error('Google did not return an ID token');
  const { payload } = await jwtVerify(body.id_token, deps.keys ?? googleKeys(), {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience: c.GOOGLE_CLIENT_ID,
  });
  return {
    email: String(payload.email ?? ''),
    emailVerified: payload.email_verified === true || payload.email_verified === 'true',
    name: String(payload.name ?? ''),
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
  };
}
