import { NextResponse } from 'next/server';
import { config, isGoogleSignInConfigured } from '@/lib/config';
import { buildAuthUrl, newOAuthState, OAUTH_COOKIE } from '@/server/google';

export const dynamic = 'force-dynamic';

/** Starts Google sign-in. */
export function GET() {
  const appUrl = config().APP_URL;
  if (!isGoogleSignInConfigured()) {
    return NextResponse.redirect(new URL('/signin?status=not_configured', appUrl));
  }
  const { state, verifier, challenge } = newOAuthState();
  const res = NextResponse.redirect(buildAuthUrl(state, challenge));
  res.cookies.set(OAUTH_COOKIE, `${state}.${verifier}`, {
    httpOnly: true,
    secure: appUrl.startsWith('https://'),
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: 600,
  });
  return res;
}
