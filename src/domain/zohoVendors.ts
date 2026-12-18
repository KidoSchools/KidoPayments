import { vendorNameKey } from './vendorName';

/** A vendor (contact) as Zoho Books lists it. */
export interface ZohoVendor {
  contactId: string;
  name: string;
  companyName: string;
  gstin: string;
  pan: string;
  active: boolean;
}

/** How an app vendor is linked to its Zoho Books vendor. */
export interface ZohoLink {
  contactId: string;
  name: string;
  /** How it was found; zoho = added from Zoho Books, app = sent to Zoho Books from here. */
  by: 'gstin' | 'pan' | 'name' | 'zoho' | 'app';
}

export interface ZohoVendorIndex {
  byGstin: Map<string, ZohoVendor[]>;
  byPan: Map<string, ZohoVendor[]>;
  byName: Map<string, ZohoVendor[]>;
}

const clean = (s: string | null | undefined) => (s ?? '').trim().toUpperCase().replace(/\s+/g, '');
/** The PAN inside a GSTIN (characters 3–12). */
export const panOfGstin = (gstin: string) => (gstin.length === 15 ? gstin.slice(2, 12) : '');

function add(map: Map<string, ZohoVendor[]>, key: string, v: ZohoVendor) {
  if (!key) return;
  const list = map.get(key) ?? [];
  if (!list.includes(v)) list.push(v);
  map.set(key, list);
}

/** Indexes Zoho's active vendors by GSTIN, PAN and name. */
export function indexZohoVendors(vendors: ZohoVendor[]): ZohoVendorIndex {
  const index: ZohoVendorIndex = { byGstin: new Map(), byPan: new Map(), byName: new Map() };
  for (const v of vendors) {
    if (!v.active) continue;
    const gstin = clean(v.gstin);
    add(index.byGstin, gstin, v);
    add(index.byPan, clean(v.pan) || panOfGstin(gstin), v);
    add(index.byName, vendorNameKey(v.name), v);
    add(index.byName, vendorNameKey(v.companyName), v);
  }
  return index;
}

const link = (v: ZohoVendor, by: ZohoLink['by']): ZohoLink => ({ contactId: v.contactId, name: v.name, by });

/**
 * Finds an app vendor in Zoho Books: by GSTIN, then PAN, then name. A match only counts when it
 * points to exactly one Zoho vendor, so a vendor is never linked to the wrong one.
 */
export function findZohoVendor(index: ZohoVendorIndex, vendor: { legalName: string; gstin?: string | null; pan?: string | null }): ZohoLink | null {
  const gstin = clean(vendor.gstin);
  const nameKey = vendorNameKey(vendor.legalName);
  const byGstin = gstin ? index.byGstin.get(gstin) : undefined;
  if (byGstin?.length === 1) return link(byGstin[0], 'gstin');

  const pan = clean(vendor.pan) || panOfGstin(gstin);
  const byPan = pan ? index.byPan.get(pan) : undefined;
  if (byPan?.length === 1) return link(byPan[0], 'pan');
  // Several Zoho vendors share the PAN (one per state, say): take the one with the same name.
  if (byPan && byPan.length > 1) {
    const named = byPan.filter((v) => vendorNameKey(v.name) === nameKey || vendorNameKey(v.companyName) === nameKey);
    if (named.length === 1) return link(named[0], 'pan');
  }

  const byName = nameKey ? index.byName.get(nameKey) : undefined;
  if (byName?.length === 1) return link(byName[0], 'name');
  return null;
}

/* ------------------------------------------------------------------ */
/* Vendor details from a Zoho Books contact                            */
/* ------------------------------------------------------------------ */

/** The parts of GET /contacts/{id} that Kido Payments uses. */
export interface ZohoContactDetail {
  contact_name?: string;
  company_name?: string;
  legal_name?: string;
  gst_no?: string;
  gst_treatment?: string;
  pan_no?: string;
  email?: string;
  phone?: string;
  mobile?: string;
  payment_terms?: number | string;
  udyam_reg_no?: string;
  billing_address?: { attention?: string; address?: string; street2?: string; city?: string; state?: string; zip?: string; phone?: string };
  contact_persons?: { first_name?: string; last_name?: string; email?: string; phone?: string; mobile?: string; designation?: string; is_primary_contact?: boolean }[];
  bank_accounts?: { beneficiary_name?: string; account_number?: string; routing_number?: string; bank_name?: string; is_primary?: boolean; status?: string }[];
}

/** Vendor fields Zoho can fill, as flat paths (bank.* for bank details). Empty values are left out. */
export type VendorPatch = Partial<Record<
  | 'legalName' | 'tradeName' | 'gstin' | 'pan' | 'address' | 'city' | 'state' | 'pin' | 'contactName' | 'designation' | 'phone'
  | 'altContact' | 'accountsEmail' | 'nameAsPerGst' | 'msmeNo' | 'bank.holder' | 'bank.account' | 'bank.ifsc' | 'bank.bankName',
  string
>> & { termsDays?: number; gstRegistered?: boolean; msme?: boolean };

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const t = (s: unknown) => (typeof s === 'string' ? s.trim() : '');

/** Maps a Zoho Books vendor to Kido Payments vendor fields. Masked or malformed bank details are skipped. */
export function vendorPatchFromZoho(c: ZohoContactDetail): VendorPatch {
  const p: VendorPatch = {};
  const put = (k: keyof VendorPatch, v: string) => {
    if (v) (p as Record<string, unknown>)[k] = v;
  };
  const company = t(c.company_name);
  const contact = t(c.contact_name);
  put('legalName', t(c.legal_name) || company || contact);
  if (contact && contact !== p.legalName) put('tradeName', contact);
  const gstin = clean(c.gst_no);
  if (GSTIN_RE.test(gstin)) {
    p.gstin = gstin;
    p.gstRegistered = true;
    put('nameAsPerGst', t(c.legal_name) || company);
  } else if (c.gst_treatment === 'business_none') p.gstRegistered = false;
  const pan = clean(c.pan_no) || panOfGstin(gstin);
  if (PAN_RE.test(pan)) p.pan = pan;

  const a = c.billing_address ?? {};
  put('address', [t(a.address), t(a.street2)].filter(Boolean).join(', '));
  put('city', t(a.city));
  put('state', t(a.state));
  put('pin', t(a.zip));

  const people = c.contact_persons ?? [];
  const primary = people.find((x) => x.is_primary_contact) ?? people[0];
  if (primary) {
    put('contactName', [t(primary.first_name), t(primary.last_name)].filter(Boolean).join(' '));
    put('designation', t(primary.designation));
  }
  put('phone', t(primary?.mobile) || t(c.mobile) || t(primary?.phone) || t(c.phone) || t(a.phone));
  const other = people.find((x) => x !== primary);
  put('altContact', other ? [[t(other.first_name), t(other.last_name)].filter(Boolean).join(' '), t(other.mobile) || t(other.phone)].filter(Boolean).join(' · ') : '');
  const email = t(primary?.email) || t(c.email);
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) p.accountsEmail = email.toLowerCase();

  const terms = Number(c.payment_terms);
  if (Number.isInteger(terms) && terms > 0 && terms <= 365) p.termsDays = terms;
  const udyam = t(c.udyam_reg_no);
  if (udyam) {
    p.msmeNo = udyam;
    p.msme = true;
  }

  const banks = (c.bank_accounts ?? []).filter((b) => (b.status ?? 'active') !== 'inactive');
  const bank = banks.find((b) => b.is_primary) ?? banks[0];
  const account = (bank?.account_number ?? '').replace(/\s+/g, '');
  const ifsc = clean(bank?.routing_number);
  // Zoho may mask account numbers (XXXX1234); only take a full one with a real IFSC.
  if (bank && /^[0-9]{6,20}$/.test(account) && IFSC_RE.test(ifsc)) {
    p['bank.account'] = account;
    p['bank.ifsc'] = ifsc;
    put('bank.holder', t(bank.beneficiary_name));
    put('bank.bankName', t(bank.bank_name));
  }
  return p;
}

type Existing = Record<string, unknown> & { bank?: Record<string, unknown> | null };

/**
 * Only the fields that are still empty on the vendor, so Zoho never overwrites what a requester or
 * Finance entered. Bank details come over together or not at all.
 */
export function blanksOnly(existing: Existing, patch: VendorPatch): VendorPatch {
  const out: VendorPatch = {};
  const empty = (v: unknown) => v == null || v === '';
  for (const [k, v] of Object.entries(patch) as [keyof VendorPatch, unknown][]) {
    if (k.startsWith('bank.')) continue;
    if (k === 'msme') {
      if (!existing.msme) out.msme = v as boolean;
      continue;
    }
    if (empty(existing[k])) (out as Record<string, unknown>)[k] = v;
  }
  if (patch['bank.account'] && empty(existing.bank?.account) && empty(existing.bank?.ifsc)) {
    for (const k of ['bank.holder', 'bank.account', 'bank.ifsc', 'bank.bankName'] as const) {
      const sub = k.slice(5);
      if (patch[k] && empty(existing.bank?.[sub])) out[k] = patch[k];
    }
  } else if (patch['bank.bankName'] && empty(existing.bank?.bankName) && existing.bank?.ifsc === patch['bank.ifsc']) {
    out['bank.bankName'] = patch['bank.bankName'];
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* A Kido Payments vendor as a new Zoho Books vendor                   */
/* ------------------------------------------------------------------ */

export interface VendorForZoho {
  legalName: string;
  tradeName?: string | null;
  gstin?: string | null;
  pan?: string | null;
  gstRegistered?: boolean | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pin?: string | null;
  contactName?: string | null;
  designation?: string | null;
  phone?: string | null;
  accountsEmail?: string | null;
  termsDays?: number | null;
}

/**
 * The body for Zoho Books' "create a contact" (vendor). Place of contact is the GSTIN's state,
 * as Zoho's two-letter code (the vendor's state is the source of supply on its bills).
 */
export function zohoContactBody(v: VendorForZoho, stateCodeOfGstin: (gstin: string) => string | null) {
  const gstin = clean(v.gstin);
  const registered = v.gstRegistered ?? Boolean(gstin);
  const [first, ...rest] = t(v.contactName).split(/\s+/).filter(Boolean);
  const body: Record<string, unknown> = {
    contact_name: t(v.tradeName) || t(v.legalName),
    company_name: t(v.legalName),
    contact_type: 'vendor',
    gst_treatment: registered && gstin ? 'business_gst' : 'business_none',
  };
  if (registered && gstin) {
    body.gst_no = gstin;
    const place = stateCodeOfGstin(gstin);
    if (place) body.place_of_contact = place;
  }
  const pan = clean(v.pan) || panOfGstin(gstin);
  if (pan) body.pan_no = pan;
  if (v.termsDays != null) body.payment_terms = v.termsDays;
  if (t(v.address) || t(v.city) || t(v.pin)) {
    body.billing_address = { address: t(v.address), city: t(v.city), state: t(v.state), zip: t(v.pin), country: 'India' };
  }
  if (first || t(v.accountsEmail) || t(v.phone)) {
    body.contact_persons = [
      {
        first_name: first ?? t(v.legalName).slice(0, 100),
        last_name: rest.join(' '),
        email: t(v.accountsEmail),
        mobile: t(v.phone),
        designation: t(v.designation),
        is_primary_contact: true,
      },
    ];
  }
  return body;
}
