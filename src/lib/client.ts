/** Browser-side API calls. Same-origin, so the session cookie goes with every request. */

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly fields: Record<string, string> = {},
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function apiFetch<T = unknown>(path: string, init: { method?: string; json?: unknown; body?: BodyInit } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.json !== undefined || init.body ? 'POST' : 'GET'),
    headers: init.json !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    credentials: 'same-origin',
  });
  if (res.status === 401) {
    // A full page load on purpose: the session is gone, so drop all client state.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/signin';
    throw new ApiError('Please sign in again.', 401);
  }
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    const fields = (data?.details?.fields as Record<string, string>) ?? {};
    throw new ApiError(data?.error ?? 'Something went wrong. Please try again.', res.status, fields, data?.details);
  }
  return data as T;
}

export async function uploadFile(file: File, purpose: 'bill' | 'document' | 'approval' | 'vendor' | 'csv') {
  const form = new FormData();
  form.append('purpose', purpose);
  form.append('file', file);
  return apiFetch<{ id: string; name: string; contentType: string; size: number }>('/api/files', { body: form });
}

/** Downloads a file response (e.g. a CSV) by posting JSON. */
export async function downloadPost(path: string, json: unknown, fallbackName: string) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(data?.error ?? 'Download failed.', res.status);
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Rupees typed by a person → paise, or null. */
export function rupeesToPaise(value: string): number | null {
  const cleaned = value.replace(/[^0-9.]/g, '');
  if (!cleaned) return null;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export const paiseToInput = (p: number | null | undefined) => (p == null ? '' : (p / 100).toFixed(2));
