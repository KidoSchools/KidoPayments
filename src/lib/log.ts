/**
 * Logs an error as plain text. Never throws.
 *
 * Passing Error objects from libraries straight to console.error can trip Next's dev
 * error overlay (it tries to build a code frame and fails), which then turns a handled
 * error into a 500. Logging text avoids that and reads the same in Cloud Run logs.
 */
export function logError(label: string, err: unknown): void {
  try {
    const e = err as { message?: unknown; stack?: unknown; status?: unknown } | null;
    const message = e && typeof e.message === 'string' ? e.message : String(err);
    const status = e && (typeof e.status === 'number' || typeof e.status === 'string') ? ` [status ${e.status}]` : '';
    const stack = e && typeof e.stack === 'string' ? `\n${e.stack.split('\n').slice(1, 6).join('\n')}` : '';
    console.error(`${label}${status}: ${message}${stack}`);
  } catch {
    // Logging must never break the request.
  }
}
