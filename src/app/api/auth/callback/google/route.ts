import { NextResponse, type NextRequest } from 'next/server';
import { connectDb } from '@/lib/db';
import { logError } from '@/lib/log';
import { isHttps, publicOrigin } from '@/lib/origin';
import { SESSION_COOKIE, sessionCookieOptions, signSession } from '@/lib/session';
import { BLOCKED_COOKIE, exchangeCode, OAUTH_COOKIE } from '@/server/google';
import { signInWithGoogle } from '@/server/users';

export const dynamic = 'force-dynamic';

/** Google redirects back here after the person picks an account. */
export async function GET(req: NextRequest) {
  // Same address the sign-in started from, so it matches the redirect URI Google saw.
  const origin = publicOrigin(req);
  const to = (path: string) => {
    const res = NextResponse.redirect(new URL(path, origin));
    res.cookies.delete({ name: OAUTH_COOKIE, path: '/api/auth' });
    return res;
  };

  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const [savedState, verifier] = (req.cookies.get(OAUTH_COOKIE)?.value ?? '').split('.');
  if (req.nextUrl.searchParams.get('error')) return to('/signin');
  if (!code || !state || !savedState || !verifier || state !== savedState) return to('/signin?status=expired');

  try {
    const profile = await exchangeCode(code, verifier, { origin });
    await connectDb();
    const result = await signInWithGoogle(profile);
    if (result.outcome !== 'ok') {
      // Show which account was refused without putting the email in the URL.
      const res = to(`/signin?status=${result.outcome}`);
      res.cookies.set(BLOCKED_COOKIE, profile.email.slice(0, 200), { httpOnly: true, sameSite: 'lax', path: '/signin', maxAge: 300, secure: isHttps(origin) });
      res.cookies.delete({ name: SESSION_COOKIE, path: '/' });
      return res;
    }
    const res = to('/');
    res.cookies.set(SESSION_COOKIE, await signSession({ sub: result.user.id, email: result.user.email, name: result.user.name }), sessionCookieOptions(origin));
    return res;
  } catch (err) {
    logError('Google sign-in failed', err);
    return to('/signin?status=error');
  }
}
