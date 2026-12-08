import { NextResponse } from 'next/server';
import { config } from '@/lib/config';
import { SESSION_COOKIE } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** Signs out. POST only, so a link on another site can't sign people out. */
export function POST() {
  const res = NextResponse.redirect(new URL('/signin', config().APP_URL), 303);
  res.cookies.delete({ name: SESSION_COOKIE, path: '/' });
  return res;
}
