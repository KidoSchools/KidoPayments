import type { Company } from '@/domain/types';
import type { ZohoContactDetail, ZohoVendor } from '@/domain/zohoVendors';
import { config } from '@/lib/config';
import { unavailable } from '@/lib/errors';

/**
 * Zoho Books (India) over its REST API. Each company has its own organisation. The access token
 * comes from the refresh token in config and is kept in memory until shortly before it expires.
 * Tokens are never logged or returned.
 */

let token: { value: string; expiresAt: number } | null = null;

/** For tests: forget the cached access token. */
export function resetZohoToken() {
  token = null;
}

export function zohoOrgId(company: Company): string | null {
  const c = config();
  return (company === 'kido' ? c.ZOHO_KIDO_ORG_ID : c.ZOHO_AMELIO_ORG_ID) || null;
}

/** Whether the Zoho connection is set up for this company (credentials and its organisation). */
export function zohoOn(company: Company): boolean {
  const c = config();
  return Boolean(c.ZOHO_CLIENT_ID && c.ZOHO_CLIENT_SECRET && c.ZOHO_REFRESH_TOKEN && zohoOrgId(company));
}

const NOT_CONNECTED = 'Couldn’t connect to Zoho Books. Ask your admin to check the Zoho connection.';

async function accessToken(): Promise<string> {
  if (token && token.expiresAt > Date.now()) return token.value;
  const c = config();
  const params = new URLSearchParams({ refresh_token: c.ZOHO_REFRESH_TOKEN ?? '', client_id: c.ZOHO_CLIENT_ID ?? '', client_secret: c.ZOHO_CLIENT_SECRET ?? '', grant_type: 'refresh_token' });
  let body: { access_token?: string; expires_in?: number };
  try {
    const res = await fetch(`${c.ZOHO_ACCOUNTS_URL}/oauth/v2/token?${params}`, { method: 'POST' });
    body = await res.json();
  } catch {
    throw unavailable(NOT_CONNECTED);
  }
  if (!body.access_token) throw unavailable(NOT_CONNECTED);
  // Renew a minute early.
  token = { value: body.access_token, expiresAt: Date.now() + Math.max(60, (body.expires_in ?? 3600) - 60) * 1000 };
  return token.value;
}

/** A request to one company's Zoho Books organisation. Writes send a JSON body, or a form for file uploads. */
export async function zohoRequest<T = Record<string, unknown>>(
  company: Company,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  opts: { query?: Record<string, string>; body?: unknown } = {},
): Promise<T> {
  const org = zohoOrgId(company);
  if (!zohoOn(company) || !org) throw unavailable(NOT_CONNECTED);
  const url = `${config().ZOHO_API_BASE}${path}?${new URLSearchParams({ organization_id: org, ...(opts.query ?? {}) })}`;
  const form = opts.body instanceof FormData;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: { Authorization: `Zoho-oauthtoken ${await accessToken()}`, ...(opts.body !== undefined && !form ? { 'Content-Type': 'application/json' } : {}) },
        ...(opts.body !== undefined ? { body: form ? (opts.body as FormData) : JSON.stringify(opts.body) } : {}),
      });
    } catch {
      throw unavailable('Zoho Books didn’t answer. Try again in a minute.');
    }
    // An expired or revoked access token: get a new one and try once more.
    if (res.status === 401 && attempt === 0) {
      token = null;
      continue;
    }
    const body = (await res.json().catch(() => ({}))) as T & { code?: number; message?: string };
    if (!res.ok || (body.code !== undefined && body.code !== 0)) {
      throw unavailable(res.status === 429 ? 'Zoho Books is busy. Try again in a minute.' : `Zoho Books didn’t accept the request${body.message ? `: ${body.message}` : '.'}`);
    }
    return body;
  }
  throw unavailable(NOT_CONNECTED);
}

/** GET from one company's Zoho Books organisation. */
export function zohoGet<T = Record<string, unknown>>(company: Company, path: string, query: Record<string, string> = {}): Promise<T> {
  return zohoRequest<T>(company, 'GET', path, { query });
}

interface ZohoContact {
  contact_id: string;
  contact_name?: string;
  company_name?: string;
  gst_no?: string;
  pan_no?: string;
  status?: string;
}

/** Every vendor in a company's Zoho Books, active or not. */
export async function listZohoVendors(company: Company): Promise<ZohoVendor[]> {
  const out: ZohoVendor[] = [];
  for (let page = 1; page <= 100; page++) {
    const r = await zohoGet<{ contacts?: ZohoContact[]; page_context?: { has_more_page?: boolean } }>(company, '/contacts', {
      contact_type: 'vendor',
      filter_by: 'Status.All',
      page: String(page),
      per_page: '200',
    });
    for (const c of r.contacts ?? []) {
      out.push({ contactId: String(c.contact_id), name: c.contact_name ?? '', companyName: c.company_name ?? '', gstin: c.gst_no ?? '', pan: c.pan_no ?? '', active: (c.status ?? 'active') === 'active' });
    }
    if (!r.page_context?.has_more_page) break;
  }
  return out;
}

/** One vendor's full record in a company's Zoho Books: address, contact people and bank accounts. */
export async function getZohoContact(company: Company, contactId: string): Promise<ZohoContactDetail> {
  const r = await zohoGet<{ contact?: ZohoContactDetail }>(company, `/contacts/${encodeURIComponent(contactId)}`);
  return r.contact ?? {};
}
