import { SignJWT, jwtVerify } from 'jose';
import { config } from './config';

export const SESSION_COOKIE = 'kp_session';

export interface SessionClaims {
  /** User id (Mongo ObjectId as string). */
  sub: string;
  email: string;
  name: string;
}

const key = () => new TextEncoder().encode(config().SESSION_SECRET);

/** Signs a session token. Roles are not stored in it; they are read fresh from the database on each request. */
export async function signSession(claims: SessionClaims, hours = config().SESSION_HOURS): Promise<string> {
  return new SignJWT({ email: claims.email, name: claims.name })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setIssuer('kido-payments')
    .setExpirationTime(`${hours}h`)
    .sign(key());
}

/** Returns the claims if the token is valid and unexpired, otherwise null. */
export async function verifySession(token: string | undefined | null): Promise<SessionClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { issuer: 'kido-payments', algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') return null;
    return { sub: payload.sub, email: payload.email, name: typeof payload.name === 'string' ? payload.name : '' };
  } catch {
    return null;
  }
}

/** `origin` is the address the person is using; cookies are Secure on https. */
export function sessionCookieOptions(origin = config().APP_URL, maxAgeSeconds = config().SESSION_HOURS * 3600) {
  return {
    httpOnly: true,
    secure: origin.startsWith('https://'),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}
