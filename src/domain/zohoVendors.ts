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
  by: 'gstin' | 'pan' | 'name';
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
