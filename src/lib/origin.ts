import { config } from './config';
import { allowedOrigins } from './cors';

/**
 * The address this request came in on (e.g. http://192.168.0.139:3000 from a phone, or
 * the Cloud Run URL), used for sign-in redirects and cookies. Only addresses on the
 * approved list (APP_URL + ALLOWED_ORIGINS) are trusted; anything else, including a
 * forged Host header, falls back to APP_URL.
 */
export function publicOrigin(req: { headers: Headers }): string {
  const c = config();
  const appOrigin = new URL(c.APP_URL).origin;
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').split(',')[0].trim();
  if (!host) return appOrigin;
  const proto = (req.headers.get('x-forwarded-proto') ?? '').split(',')[0].trim() || new URL(c.APP_URL).protocol.replace(':', '');
  let candidate: string;
  try {
    candidate = new URL(`${proto}://${host}`).origin;
  } catch {
    return appOrigin;
  }
  return allowedOrigins(c.APP_URL, c.ALLOWED_ORIGINS ?? '').includes(candidate) ? candidate : appOrigin;
}

export const isHttps = (origin: string) => origin.startsWith('https://');
