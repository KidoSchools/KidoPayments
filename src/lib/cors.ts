/**
 * CORS for /api. The app's own origin is always allowed; other origins only
 * if listed in ALLOWED_ORIGINS. Credentials are allowed, so we never echo "*".
 */
export const CORS_METHODS = 'GET,POST,PUT,PATCH,DELETE,OPTIONS';
export const CORS_HEADERS = 'Content-Type,Authorization,X-Requested-With';

export function allowedOrigins(appUrl: string, extra: string): string[] {
  const origins = new Set<string>();
  try {
    origins.add(new URL(appUrl).origin);
  } catch {
    // ignore a malformed APP_URL; config validation reports it
  }
  for (const raw of extra.split(',')) {
    const value = raw.trim();
    if (!value) continue;
    try {
      origins.add(new URL(value).origin);
    } catch {
      // skip malformed entries
    }
  }
  return [...origins];
}

/** Returns the CORS headers for a request from `origin`, or null if that origin isn't allowed. */
export function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> | null {
  if (!origin || !allowed.includes(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': CORS_METHODS,
    'Access-Control-Allow-Headers': CORS_HEADERS,
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}
