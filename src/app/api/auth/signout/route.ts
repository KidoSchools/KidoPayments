import { NextResponse, type NextRequest } from 'next/server';
import { publicOrigin } from '@/lib/origin';
import { SESSION_COOKIE } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** Signs out. POST only, so a link on another site can't sign people out. */
export function POST(req: NextRequest) {
  const res = NextResponse.redirect(new URL('/signin', publicOrigin(req)), 303);
  res.cookies.delete({ name: SESSION_COOKIE, path: '/' });
  return res;
}
