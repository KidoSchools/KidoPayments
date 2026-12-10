import { NextResponse, type NextRequest } from 'next/server';
import { isGoogleSignInConfigured } from '@/lib/config';
import { isHttps, publicOrigin } from '@/lib/origin';
import { buildAuthUrl, newOAuthState, OAUTH_COOKIE } from '@/server/google';

export const dynamic = 'force-dynamic';

/** Starts Google sign-in, coming back to the same address the person is using. */
export function GET(req: NextRequest) {
  const origin = publicOrigin(req);
  if (!isGoogleSignInConfigured()) {
    return NextResponse.redirect(new URL('/signin?status=not_configured', origin));
  }
  const { state, verifier, challenge } = newOAuthState();
  const res = NextResponse.redirect(buildAuthUrl(state, challenge, origin));
  res.cookies.set(OAUTH_COOKIE, `${state}.${verifier}`, {
    httpOnly: true,
    secure: isHttps(origin),
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: 600,
  });
  return res;
}
