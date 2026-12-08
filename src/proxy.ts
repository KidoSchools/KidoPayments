import { NextResponse, type NextRequest } from 'next/server';
import { allowedOrigins, corsHeaders } from '@/lib/cors';
import { SESSION_COOKIE, verifySession } from '@/lib/session';

/** Pages anyone can open without signing in. API routes check the session themselves. */
const PUBLIC_PAGES = ['/signin'];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isApi = pathname.startsWith('/api/');

  if (isApi) {
    const origin = req.headers.get('origin');
    const allowed = allowedOrigins(process.env.APP_URL ?? req.nextUrl.origin, process.env.ALLOWED_ORIGINS ?? '');
    // Same-origin requests from the app itself carry its own origin.
    if (!allowed.includes(req.nextUrl.origin)) allowed.push(req.nextUrl.origin);
    const headers = corsHeaders(origin, allowed);

    if (req.method === 'OPTIONS') {
      return headers ? new NextResponse(null, { status: 204, headers }) : new NextResponse(null, { status: 403 });
    }
    if (origin && !headers) {
      return NextResponse.json({ error: 'This origin is not allowed.' }, { status: 403 });
    }
    const res = NextResponse.next();
    if (headers) for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
    return res;
  }

  // Pages: send signed-out visitors to the sign-in screen.
  if (PUBLIC_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next();
  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!session) {
    const url = req.nextUrl.clone();
    url.pathname = '/signin';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Everything except Next internals and static files.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|brand/|.*\\.(?:png|jpg|jpeg|svg|webp|ico)$).*)'],
};
