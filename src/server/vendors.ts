import { z } from 'zod';
import { canVerifyVendors } from '@/domain/access';
import { COMPANIES, TDS_SECTIONS, type Company } from '@/domain/types';
import { vendorNameKey } from '@/domain/vendorName';
import { cell, issuesText, readCsv, yesNo } from '@/lib/csv';
import { badRequest, conflict, forbidden, notFound, unavailable } from '@/lib/errors';
import { isValidId, toId } from '@/models/common';
import { CostCategory } from '@/models/Masters';
import { BUSINESS_TYPES, ENTITY_TYPES, PAYMENT_TERMS_TYPES, Vendor, VENDOR_DOC_KINDS, VENDOR_STATUSES } from '@/models/Vendor';
import { Bill } from '@/models/Bill';
import { entityOfBusiness, onboardingMissing } from '@/domain/vendorOnboarding';
import { blanksOnly, findZohoVendor, indexZohoVendors, panOfGstin, vendorPatchFromZoho, zohoContactBody, type VendorForZoho, type ZohoLink, type ZohoVendor } from '@/domain/zohoVendors';
import { audit } from './audit';
import type { Actor } from './context';
import { applyVendorTds } from './tds';
import { getZohoContact, listZohoVendors, zohoOn, zohoOrgId, zohoRequest } from './zoho';
import { stateOfGstin } from '@/domain/gstStates';

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;

const upper = (s: string) => s.trim().toUpperCase().replace(/\s+/g, '');
const optionalPattern = (re: RegExp, message: string) =>
  z
    .string()
    .optional()
    .default('')
    .transform(upper)
    .refine((v) => v === '' || re.test(v), message);
const idOrNull = z
  .union([z.string().refine(isValidId, 'Pick one from the list.'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

const text = (max: number) => z.string().trim().max(max).default('');

export const vendorInput = z.object({
  legalName: z.string().trim().min(1, 'Enter the legal name.').max(200),
  tradeName: text(200),
  businessType: z.enum(BUSINESS_TYPES).nullable().default(null),
  natureOfSupply: text(300),
  gstin: optionalPattern(GSTIN_RE, 'Enter a valid 15-character GSTIN.'),
  pan: optionalPattern(PAN_RE, 'Enter a valid 10-character PAN.'),
  entityType: z.enum(ENTITY_TYPES).default('company'),
  address: z.string().trim().max(500).default(''),
  city: text(100),
  state: text(100),
  pin: z.string().trim().default('').refine((v) => v === '' || /^[0-9]{6}$/.test(v), 'Enter a 6-digit PIN code.'),
  contactName: z.string().trim().max(100).default(''),
  designation: text(100),
  phone: z.string().trim().max(30).default(''),
  altContact: text(200),
  nameAsPerPan: text(200),
  gstRegistered: z.boolean().nullable().default(null),
  nameAsPerGst: text(200),
  gstState: text(100),
  msmeNo: text(40),
  paymentTermsType: z.enum(PAYMENT_TERMS_TYPES).nullable().default(null),
  billingNameAddress: text(500),
  accountsEmail: z.union([z.string().trim().toLowerCase().email('Enter a valid email.'), z.literal('')]).default(''),
  tdsRates: z
    .array(z.object({ categoryId: idOrNull, section: z.enum(TDS_SECTIONS), rate: z.number().min(0).max(100) }))
    .default([]),
  ldc: z
    .object({ number: z.string().trim().default(''), rate: z.number().min(0).max(100).nullable().default(null), validUntil: z.coerce.date().nullable().default(null) })
    .nullable()
    .default(null),
  bank: z
    .object({
      holder: z.string().trim().max(200).default(''),
      account: z
        .string()
        .default('')
        .transform((s) => s.replace(/\s+/g, ''))
        .refine((v) => v === '' || /^[0-9]{6,20}$/.test(v), 'Enter a valid account number.'),
      ifsc: optionalPattern(IFSC_RE, 'Enter a valid 11-character IFSC.'),
      bankName: text(100),
      branch: text(100),
      branchAddress: text(300),
    })
    .default({ holder: '', account: '', ifsc: '', bankName: '', branch: '', branchAddress: '' }),
  termsDays: z.number().int().min(0).max(365).nullable().default(null),
  usualCategoryId: idOrNull,
  msme: z.boolean().default(false),
  documents: z.array(z.object({ kind: z.enum(VENDOR_DOC_KINDS), fileId: z.string().refine(isValidId) })).default([]),
});
export type VendorInput = z.input<typeof vendorInput>;

/** The onboarding form a requester fills in for a new vendor: everything except Finance's TDS and category settings. */
export const requesterVendorInput = vendorInput.omit({ tdsRates: true, ldc: true, usualCategoryId: true });

/** What a requester can fill in when a bill comes from a new vendor. */
export const quickVendorInput = vendorInput.pick({ legalName: true, gstin: true, pan: true, address: true, contactName: true, phone: true, accountsEmail: true });

/** Problems that stop a vendor being verified. */
export function verificationProblems(v: z.infer<typeof vendorInput>): string[] {
  const out: string[] = [];
  if (!v.gstin && !v.pan) out.push('Add the GSTIN or PAN.');
  if (!v.bank.holder || !v.bank.account || !v.bank.ifsc) out.push('Add the bank account holder, number and IFSC.');
  if (!v.tdsRates.some((r) => r.categoryId === null)) out.push('Add the TDS for “All other categories”.');
  return out;
}

function toDoc(v: z.infer<typeof vendorInput>) {
  return {
    ...v,
    entityType: entityOfBusiness(v.businessType) ?? v.entityType,
    tdsRates: v.tdsRates.map((r) => ({ ...r, categoryId: r.categoryId ? toId(r.categoryId) : null })),
    usualCategoryId: v.usualCategoryId ? toId(v.usualCategoryId) : undefined,
    termsDays: v.termsDays ?? undefined,
    ldc: v.ldc && v.ldc.number ? v.ldc : undefined,
    documents: v.documents.map((d) => ({ kind: d.kind, fileId: toId(d.fileId) })),
  };
}

async function checkGstinFree(gstin: string, selfId?: string) {
  if (!gstin) return;
  const clash = await Vendor.findOne({ gstin, ...(selfId ? { _id: { $ne: selfId } } : {}) }).select('legalName').lean();
  if (clash) throw conflict(`${clash.legalName} already has GSTIN ${gstin}.`, { vendorId: String(clash._id) });
}

async function checkCategories(v: z.infer<typeof vendorInput>) {
  const ids = [...v.tdsRates.map((r) => r.categoryId), v.usualCategoryId].filter(Boolean) as string[];
  if (ids.length && (await CostCategory.countDocuments({ _id: { $in: ids } })) !== new Set(ids).size) throw badRequest('Pick categories from the list.');
}

/**
 * Admin / Finance save a vendor. `verify` checks it is complete and marks it verified,
 * so its bills can go into payment runs.
 */
export async function saveVendor(actor: Actor, input: VendorInput, opts: { id?: string; verify?: boolean } = {}) {
  if (!canVerifyVendors(actor)) throw forbidden();
  const v = vendorInput.parse(input);
  await checkGstinFree(v.gstin, opts.id);
  await checkCategories(v);
  if (opts.verify) {
    const problems = verificationProblems(v);
    if (problems.length) throw badRequest(problems.join(' '), { problems });
  }
  const existing = opts.id ? await Vendor.findById(opts.id) : null;
  if (opts.id && !existing) throw notFound('Vendor not found.');
  const fields = {
    ...toDoc(v),
    ...(opts.verify ? { status: 'verified', verifiedBy: toId(actor.id), verifiedAt: new Date() } : {}),
  };
  let doc;
  if (existing) {
    // Changing bank details on a verified vendor needs a fresh verification.
    const bankChanged =
      existing.bank?.account !== v.bank.account || existing.bank?.ifsc !== v.bank.ifsc || existing.bank?.holder !== v.bank.holder;
    if (existing.status === 'verified' && bankChanged && !opts.verify) Object.assign(fields, { status: 'to_verify' });
    existing.set(fields);
    doc = await existing.save();
  } else {
    doc = await Vendor.create({ ...fields, createdBy: toId(actor.id) });
  }
  if (doc.status === 'verified') await applyVendorTds(doc._id);
  await audit(
    actor,
    'vendor',
    String(doc._id),
    opts.verify ? 'verified' : opts.id ? 'updated' : 'added',
    `${opts.verify ? 'Verified' : opts.id ? 'Updated' : 'Added'} vendor ${v.legalName}`,
    { status: doc.status },
  );
  return doc.toObject();
}

/** A requester adds a vendor from a bill. It waits for Finance to verify. */
export async function addVendorFromBill(actor: Actor, input: z.input<typeof quickVendorInput>) {
  const v = quickVendorInput.parse(input);
  if (v.gstin) {
    const same = await Vendor.findOne({ gstin: v.gstin }).lean();
    if (same) return same;
  }
  const doc = await Vendor.create({ ...v, status: 'to_verify', source: 'bill', createdBy: toId(actor.id) });
  await audit(actor, 'vendor', String(doc._id), 'added_from_bill', `Added vendor ${v.legalName} from a bill, for Finance to verify`);
  return doc.toObject();
}

export async function setVendorStatus(actor: Actor, id: string, status: (typeof VENDOR_STATUSES)[number]) {
  if (!canVerifyVendors(actor)) throw forbidden();
  const doc = await Vendor.findById(id);
  if (!doc) throw notFound('Vendor not found.');
  if (status === 'verified') {
    const problems = verificationProblems(vendorInput.parse(JSON.parse(JSON.stringify(doc.toObject()))));
    if (problems.length) throw badRequest(problems.join(' '), { problems });
    doc.set({ verifiedBy: toId(actor.id), verifiedAt: new Date() });
  }
  doc.status = status;
  await doc.save();
  if (status === 'verified') await applyVendorTds(doc._id);
  await audit(actor, 'vendor', id, status, `${status === 'blocked' ? 'Blocked' : status === 'verified' ? 'Verified' : 'Reopened'} vendor ${doc.legalName}`);
  return doc.toObject();
}

/** Bills still on their way to being paid. A vendor on one of these is needed now. */
const LIVE_BILL_STATUSES = ['awaiting_l1', 'awaiting_l2', 'awaiting_finance', 'scheduled', 'sent_back'];

/** Vendors to verify that a bill is waiting on (not the many imported from Zoho that nobody has billed yet). */
export async function vendorIdsNeededForBills() {
  const ids = await Bill.distinct('vendorId', { status: { $in: LIVE_BILL_STATUSES }, vendorId: { $ne: null } });
  return Vendor.find({ _id: { $in: ids }, status: 'to_verify' }).distinct('_id');
}

/** Status filter: to_verify, verified, blocked, or "needed" (to verify, with bills waiting on it). */
export async function listVendors(filter: { status?: string; q?: string } = {}) {
  const query: Record<string, unknown> = {};
  if (filter.status === 'needed') query._id = { $in: await vendorIdsNeededForBills() };
  else if (filter.status && (VENDOR_STATUSES as readonly string[]).includes(filter.status)) query.status = filter.status;
  if (filter.q) {
    const rx = new RegExp(filter.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$or = [{ legalName: rx }, { tradeName: rx }, { gstin: rx }, { pan: rx }];
  }
  return Vendor.find(query).sort({ legalName: 1 }).limit(500).lean();
}

/** How many vendors match a filter (the list shows at most 500). */
export async function countVendors(filter: { status?: string } = {}) {
  if (filter.status === 'needed') return (await vendorIdsNeededForBills()).length;
  return Vendor.countDocuments(filter.status && (VENDOR_STATUSES as readonly string[]).includes(filter.status) ? { status: filter.status } : {});
}

/** Minimal vendor list for requesters picking a vendor on a bill. */
export async function searchVendorsBrief(q: string) {
  const vendors = await listVendors({ q });
  return vendors
    .filter((v) => v.status !== 'blocked')
    .slice(0, 50)
    .map((v) => ({ id: String(v._id), legalName: v.legalName, gstin: v.gstin ?? '', status: v.status }));
}

export async function getVendor(id: string) {
  if (!isValidId(id)) throw notFound('Vendor not found.');
  const v = await Vendor.findById(id).lean();
  if (!v) throw notFound('Vendor not found.');
  return v;
}

/* ------------------------------------------------------------------ */
/* Requesters fill in the onboarding form                              */
/* ------------------------------------------------------------------ */

/**
 * Who may fill in a vendor's onboarding details: Finance and admins always; a requester while the
 * vendor waits for verification, if they added it or have a bill from it.
 */
export async function canEditVendorDetails(actor: Actor, vendor: { _id: unknown; status?: string | null; createdBy?: unknown }) {
  if (canVerifyVendors(actor)) return true;
  if (vendor.status !== 'to_verify' || !actor.roles.includes('requester')) return false;
  if (vendor.createdBy && String(vendor.createdBy) === actor.id) return true;
  return Boolean(await Bill.exists({ vendorId: vendor._id, requesterId: toId(actor.id) }));
}

/** The vendor for the onboarding form, if this person may see it. */
export async function getVendorForDetails(actor: Actor, id: string) {
  const v = await getVendor(id);
  if (!(await canEditVendorDetails(actor, v))) throw notFound('Vendor not found.');
  return v;
}

/** A requester saves the onboarding form. Finance's TDS, category and status are left alone. */
export async function saveVendorDetails(actor: Actor, id: string, input: z.input<typeof requesterVendorInput>) {
  if (canVerifyVendors(actor)) throw forbidden();
  const doc = isValidId(id) ? await Vendor.findById(id) : null;
  if (!doc || !(await canEditVendorDetails(actor, doc))) throw notFound('Vendor not found.');
  const v = requesterVendorInput.parse(input);
  await checkGstinFree(v.gstin, id);
  doc.set({
    ...v,
    entityType: entityOfBusiness(v.businessType) ?? v.entityType,
    documents: v.documents.map((d) => ({ kind: d.kind, fileId: toId(d.fileId) })),
  });
  await doc.save();
  await audit(actor, 'vendor', id, 'details_added', `Filled in vendor details for ${doc.legalName}`);
  return doc.toObject();
}

/** What's still missing from a vendor's onboarding form. */
export const vendorMissing = onboardingMissing;

/* ------------------------------------------------------------------ */
/* Zoho Books                                                          */
/* ------------------------------------------------------------------ */

export interface ZohoRefreshResult {
  checkedAt: Date;
  /** Vendors added from Zoho Books that weren't in Kido Payments yet. */
  added: number;
  /** Vendors whose empty details (address, contacts, bank) were filled from Zoho Books. */
  detailed: number;
  companies: { company: Company; inZoho: number; found: number; notFound: number }[];
}

/** How many vendors' full details one refresh reads (one Zoho call each; Zoho allows 100 a minute). */
export const DETAILS_PER_REFRESH = 40;

const GROUP_KEY = (v: ZohoVendor) => {
  const gstin = v.gstin.trim().toUpperCase();
  if (GSTIN_RE.test(gstin)) return `g:${gstin}`;
  const pan = v.pan.trim().toUpperCase();
  return PAN_RE.test(pan) ? `p:${pan}:${vendorNameKey(v.companyName || v.name)}` : `n:${vendorNameKey(v.companyName || v.name)}`;
};

/**
 * Brings Kido Payments' vendors in line with Zoho Books:
 * 1. links every vendor to its Zoho vendor in each company (by GSTIN, PAN or name);
 * 2. adds Zoho's active vendors that aren't here yet, to verify when a bill needs them;
 * 3. fills empty details (address, contacts, bank) from Zoho for vendors bills are waiting on.
 * Only reads from Zoho. Never overwrites what someone entered here.
 */
export async function refreshVendorsFromZoho(actor: Actor): Promise<ZohoRefreshResult> {
  if (!canVerifyVendors(actor)) throw forbidden();
  const companies = COMPANIES.filter((c) => zohoOn(c));
  if (!companies.length) throw badRequest('Zoho Books isn’t connected yet. Ask your admin to set it up.');

  // Both companies can point at the same organisation (while testing): read it once.
  const byOrg = new Map<string, Promise<ZohoVendor[]>>();
  const lists = new Map<Company, ZohoVendor[]>();
  for (const c of companies) {
    const org = zohoOrgId(c)!;
    if (!byOrg.has(org)) byOrg.set(org, listZohoVendors(c));
    lists.set(c, await byOrg.get(org)!);
  }
  const indexes = new Map(companies.map((c) => [c, indexZohoVendors(lists.get(c)!)]));

  // 1. Link the vendors already here.
  const checkedAt = new Date();
  const vendors = await Vendor.find({}).select('legalName gstin pan zoho').lean();
  const activeIds = new Map(companies.map((c) => [c, new Map(lists.get(c)!.filter((z) => z.active).map((z) => [z.contactId, z]))]));
  const counts = new Map(companies.map((c) => [c, { found: 0, notFound: 0 }]));
  const linked = new Map(companies.map((c) => [c, new Set<string>()]));
  const ops: Parameters<typeof Vendor.bulkWrite>[0] = vendors.map((v) => {
    const $set: Record<string, unknown> = { 'zoho.checkedAt': checkedAt };
    const $unset: Record<string, ''> = {};
    for (const c of companies) {
      // A link made earlier (added from Zoho, or sent to Zoho from here) stays while that Zoho vendor is active.
      const kept = v.zoho?.[c]?.contactId ? activeIds.get(c)!.get(v.zoho[c].contactId) : undefined;
      const found = findZohoVendor(indexes.get(c)!, v) ?? (kept ? { contactId: kept.contactId, name: kept.name, by: (v.zoho![c]!.by ?? 'zoho') as ZohoLink['by'] } : null);
      if (found) {
        $set[`zoho.${c}`] = found;
        linked.get(c)!.add(found.contactId);
      } else $unset[`zoho.${c}`] = '';
      counts.get(c)![found ? 'found' : 'notFound']++;
    }
    return { updateOne: { filter: { _id: v._id }, update: { $set, ...(Object.keys($unset).length ? { $unset } : {}) } } };
  });

  // 2. Add Zoho's active vendors nobody here is linked to. The same vendor in both companies becomes one vendor.
  const groups = new Map<string, { first: ZohoVendor; links: Partial<Record<Company, ZohoVendor>> }>();
  for (const c of companies) {
    for (const z of lists.get(c)!) {
      if (!z.active || linked.get(c)!.has(z.contactId) || !(z.companyName || z.name).trim()) continue;
      const key = GROUP_KEY(z);
      const g = groups.get(key) ?? { first: z, links: {} };
      g.links[c] ??= z;
      groups.set(key, g);
    }
  }
  const takenGstins = new Set(vendors.map((v) => v.gstin).filter(Boolean));
  const fresh = [];
  for (const g of groups.values()) {
    const gstin = g.first.gstin.trim().toUpperCase();
    const validGstin = GSTIN_RE.test(gstin) ? gstin : '';
    if (validGstin && takenGstins.has(validGstin)) continue;
    if (validGstin) takenGstins.add(validGstin);
    const pan = g.first.pan.trim().toUpperCase() || panOfGstin(validGstin);
    const zoho: Record<string, unknown> = { checkedAt };
    for (const [c, z] of Object.entries(g.links)) zoho[c] = { contactId: z!.contactId, name: z!.name, by: 'zoho' };
    fresh.push({
      legalName: (g.first.companyName || g.first.name).trim(),
      tradeName: g.first.companyName && g.first.name !== g.first.companyName ? g.first.name.trim() : '',
      gstin: validGstin || undefined,
      pan: PAN_RE.test(pan) ? pan : '',
      gstRegistered: validGstin ? true : null,
      status: 'to_verify',
      source: 'zoho',
      zoho,
      createdBy: toId(actor.id),
    });
  }
  if (ops.length) await Vendor.bulkWrite(ops);
  for (let i = 0; i < fresh.length; i += 500) await Vendor.insertMany(fresh.slice(i, i + 500), { ordered: false });

  // 3. Full details for vendors that bills are waiting on, oldest-checked first.
  const neededIds = await vendorIdsNeededForBills();
  const needed = await Vendor.find({ _id: { $in: neededIds } }).sort({ 'zoho.detailsAt': 1 }).limit(DETAILS_PER_REFRESH).lean();
  let detailed = 0;
  for (const v of needed) {
    try {
      if (await fillFromZoho(v, companies)) detailed++;
    } catch {
      // One vendor Zoho can't return shouldn't stop the rest; it's tried again next time.
    }
  }

  const result: ZohoRefreshResult = {
    checkedAt,
    added: fresh.length,
    detailed,
    companies: companies.map((c) => ({ company: c, inZoho: lists.get(c)!.filter((z) => z.active).length, ...counts.get(c)! })),
  };
  await audit(
    actor,
    'vendor',
    null,
    'zoho_refreshed',
    `Refreshed vendors from Zoho Books: ${result.added} added, ${result.detailed} filled in; ${result.companies.map((r) => `${r.company} ${r.found} found, ${r.notFound} not found`).join('; ')}`,
  );
  return result;
}

/** Copies empty details from the vendor's Zoho record (the billed company's first). Returns whether anything changed. */
async function fillFromZoho(v: Record<string, unknown> & { _id: unknown; zoho?: { kido?: { contactId?: string } | null; amelio?: { contactId?: string } | null } | null }, companies: Company[]) {
  const company = companies.find((c) => v.zoho?.[c]?.contactId);
  if (!company) return false;
  const patch = blanksOnly(v as Parameters<typeof blanksOnly>[0], vendorPatchFromZoho(await getZohoContact(company, v.zoho![company]!.contactId!)));
  if (patch.pin && !/^[0-9]{6}$/.test(patch.pin)) delete patch.pin;
  await Vendor.updateOne({ _id: v._id }, { $set: { ...patch, 'zoho.detailsAt': new Date() } });
  return Object.keys(patch).length > 0;
}

/** Finance fills one vendor's empty details from Zoho Books. */
export async function refreshVendorDetailsFromZoho(actor: Actor, id: string) {
  if (!canVerifyVendors(actor)) throw forbidden();
  const companies = COMPANIES.filter((c) => zohoOn(c));
  if (!companies.length) throw badRequest('Zoho Books isn’t connected yet. Ask your admin to set it up.');
  const v = await getVendor(id);
  if (!companies.some((c) => v.zoho?.[c]?.contactId)) throw badRequest('This vendor isn’t linked to Zoho Books yet. Use “Refresh vendors from Zoho” on the vendors list first.');
  const changed = await fillFromZoho(v as unknown as Parameters<typeof fillFromZoho>[0], companies);
  await audit(actor, 'vendor', id, 'zoho_details', `Filled in details for ${v.legalName} from Zoho Books`);
  return { changed };
}

export interface SendToZohoResult {
  company: Company;
  contactId: string;
  /** Already in Zoho (found by GSTIN, PAN or name), so linked rather than created. */
  alreadyThere: boolean;
}

/**
 * Finance sends a verified vendor to a company's Zoho Books, so its bills can be booked there
 * without anyone typing it in Zoho. If Zoho already has the vendor it's linked instead.
 * Bank details stay in Kido Payments: Zoho's API only takes US (ACH) bank accounts.
 */
export async function sendVendorToZoho(actor: Actor, id: string, company: Company): Promise<SendToZohoResult> {
  if (!canVerifyVendors(actor)) throw forbidden();
  if (!zohoOn(company)) throw badRequest('Zoho Books isn’t connected for that company yet. Ask your admin to set it up.');
  const v = await getVendor(id);
  if (v.status !== 'verified') throw badRequest('Verify the vendor first, so only checked details go to Zoho Books.');
  if (v.zoho?.[company]?.contactId) throw conflict('This vendor is already in that company’s Zoho Books.');

  const existing = findZohoVendor(indexZohoVendors(await listZohoVendors(company)), v);
  let contactId: string;
  let name: string;
  let alreadyThere = false;
  if (existing) {
    ({ contactId, name } = existing);
    alreadyThere = true;
  } else {
    const r = await zohoRequest<{ contact?: { contact_id?: string; contact_name?: string } }>(company, 'POST', '/contacts', {
      body: zohoContactBody(v as unknown as VendorForZoho, (g) => stateOfGstin(g)?.code ?? null),
    });
    if (!r.contact?.contact_id) throw unavailable('Zoho Books didn’t return the new vendor. Refresh vendors from Zoho before trying again.');
    contactId = String(r.contact.contact_id);
    name = r.contact.contact_name ?? v.legalName;
  }
  await Vendor.updateOne({ _id: v._id }, { $set: { [`zoho.${company}`]: { contactId, name, by: alreadyThere ? 'gstin' : 'app' }, 'zoho.checkedAt': new Date() } });

  await audit(
    actor,
    'vendor',
    id,
    'sent_to_zoho',
    `${alreadyThere ? 'Linked' : 'Sent'} ${v.legalName} ${alreadyThere ? 'to its vendor in' : 'to'} ${company}'s Zoho Books`,
  );
  return { company, contactId, alreadyThere };
}

/** When vendors were last checked against Zoho Books, and which companies are connected. */
export async function zohoVendorStatus() {
  const last = await Vendor.findOne({ 'zoho.checkedAt': { $exists: true } }).sort({ 'zoho.checkedAt': -1 }).select('zoho.checkedAt').lean();
  return { connected: COMPANIES.filter((c) => zohoOn(c)), checkedAt: last?.zoho?.checkedAt ?? null };
}

/** Vendors Finance needs to verify because a bill is waiting on them. */
export async function countVendorsToVerify() {
  return (await vendorIdsNeededForBills()).length;
}

/** Masks all but the last 4 digits of a bank account. */
export const maskAccount = (account: string | null | undefined) => (account ? `•••• ${account.slice(-4)}` : '');

/* ------------------------------------------------------------------ */
/* Bulk import                                                         */
/* ------------------------------------------------------------------ */

export interface VendorImportResult {
  added: number;
  updated: number;
  /** Verified vendors whose bank details changed, sent back for verification. */
  reverify: number;
  errors: { row: number; message: string }[];
}

const ENTITY_ALIASES: Record<string, (typeof ENTITY_TYPES)[number]> = {
  company: 'company', pvt_ltd: 'company', private_limited: 'company', ltd: 'company', limited: 'company', llp: 'firm',
  firm: 'firm', partnership: 'firm', proprietorship: 'individual', proprietor: 'individual', individual: 'individual',
};

/**
 * Imports vendors from a CSV. Rows are matched to existing vendors on GSTIN, then PAN,
 * then name; blank cells keep what's saved. New vendors wait for Finance to verify, and a
 * verified vendor whose bank details change goes back for verification. Nothing is saved
 * if any row has a problem.
 */
export async function importVendorsCsv(actor: Actor, csv: string | Buffer): Promise<VendorImportResult> {
  if (!canVerifyVendors(actor)) throw forbidden();
  const { rows } = readCsv(csv, { required: ['legal_name'], maxRows: 5000 });
  const existing = await Vendor.find({}).lean();
  const byGstin = new Map(existing.filter((v) => v.gstin).map((v) => [v.gstin as string, v]));
  const byPan = new Map(existing.filter((v) => v.pan).map((v) => [v.pan as string, v]));
  const byName = new Map(existing.map((v) => [vendorNameKey(v.legalName), v]));
  const categories = await CostCategory.find({ status: 'active' }).select('code name').lean();
  const catBy = new Map<string, string>();
  for (const c of categories) {
    catBy.set(c.code.toLowerCase(), String(c._id));
    catBy.set(c.name.trim().toLowerCase(), String(c._id));
  }

  const errors: VendorImportResult['errors'] = [];
  const plans: { id: string | null; data: z.infer<typeof vendorInput>; wasVerified: boolean; bankChanged: boolean; status: string }[] = [];
  const seen = new Set<string>();
  for (const { row, values } of rows) {
    const problems: string[] = [];
    const gstin = upper(cell(values, 'gstin'));
    const pan = upper(cell(values, 'pan'));
    const legalName = cell(values, 'legal_name', 'vendor_name', 'name');
    const match = (gstin && byGstin.get(gstin)) || (pan && byPan.get(pan)) || byName.get(vendorNameKey(legalName)) || null;
    const id = match ? String(match._id) : null;
    const key = id ?? gstin ?? vendorNameKey(legalName);
    if (seen.has(key)) problems.push('This vendor appears more than once in the file.');
    seen.add(key);

    // Start from what's saved; non-empty cells overwrite it.
    const base: Record<string, unknown> = match ? JSON.parse(JSON.stringify(match)) : {};
    const bank = { holder: '', account: '', ifsc: '', ...((base.bank as object) ?? {}) } as Record<string, string>;
    const set = (k: string, v: unknown) => {
      if (v !== '' && v != null) base[k] = v;
    };
    set('legalName', legalName);
    set('gstin', gstin);
    set('pan', pan);
    set('address', cell(values, 'address'));
    set('contactName', cell(values, 'contact_name', 'contact'));
    set('phone', cell(values, 'phone', 'mobile'));
    set('accountsEmail', cell(values, 'accounts_email', 'email'));
    const entity = cell(values, 'entity_type', 'type');
    if (entity) {
      const e = ENTITY_ALIASES[entity.toLowerCase().replace(/[^a-z]+/g, '_')];
      if (e) base.entityType = e;
      else problems.push(`Entity type “${entity}” should be company, firm or individual.`);
    }
    const account = cell(values, 'bank_account', 'account_number');
    if (/e\+/i.test(account)) problems.push('Excel has turned the bank account number into a short form like 1.23E+11. Format that column as Text and type the numbers again.');
    else if (account) bank.account = account;
    if (cell(values, 'bank_holder', 'account_holder')) bank.holder = cell(values, 'bank_holder', 'account_holder');
    if (cell(values, 'bank_ifsc', 'ifsc')) bank.ifsc = cell(values, 'bank_ifsc', 'ifsc');
    base.bank = bank;
    const terms = cell(values, 'terms_days', 'payment_terms_days', 'terms');
    if (terms) {
      const n = Number(terms);
      if (Number.isInteger(n)) base.termsDays = n;
      else problems.push(`Terms “${terms}” should be a number of days.`);
    }
    const usual = cell(values, 'usual_category', 'category');
    if (usual) {
      const cid = catBy.get(usual.trim().toLowerCase());
      if (cid) base.usualCategoryId = cid;
      else problems.push(`No active category matches “${usual}”.`);
    }
    const msme = cell(values, 'msme');
    if (msme) {
      const b = yesNo(msme);
      if (b == null) problems.push(`MSME should be yes or no, not “${msme}”.`);
      else base.msme = b;
    }
    const section = cell(values, 'tds_section').toUpperCase();
    if (section) {
      const sec = section === 'NONE' ? 'none' : section;
      const rateText = cell(values, 'tds_rate');
      const rate = sec === 'none' ? 0 : Number(rateText.replace('%', ''));
      if (!(TDS_SECTIONS as readonly string[]).includes(sec)) problems.push(`TDS section “${section}” isn’t one of ${TDS_SECTIONS.join(', ')}.`);
      else if (sec !== 'none' && (!rateText || Number.isNaN(rate))) problems.push('Add the TDS rate for that section.');
      else {
        const others = ((base.tdsRates as { categoryId: unknown }[]) ?? []).filter((r) => r.categoryId);
        base.tdsRates = [...others, { categoryId: null, section: sec, rate }];
      }
    }
    // Keep only fields the form knows about (drops _id, status, timestamps and the like).
    const result = vendorInput.safeParse(pickInput(base));
    if (!result.success) problems.push(issuesText(result.error.issues));
    if (problems.length) {
      errors.push({ row, message: problems.join(' ') });
      continue;
    }
    const d = result.data!;
    const bankChanged = Boolean(match) && (match!.bank?.account !== d.bank.account || match!.bank?.ifsc !== d.bank.ifsc || match!.bank?.holder !== d.bank.holder);
    plans.push({ id, data: d, wasVerified: match?.status === 'verified', bankChanged, status: (match?.status as string) ?? 'to_verify' });
  }
  if (errors.length) return { added: 0, updated: 0, reverify: 0, errors };

  let added = 0;
  let updated = 0;
  let reverify = 0;
  for (const p of plans) {
    if (p.id) {
      const back = p.wasVerified && p.bankChanged;
      await Vendor.updateOne({ _id: p.id }, { $set: { ...toDoc(p.data), ...(back ? { status: 'to_verify' } : {}) } }, { runValidators: true });
      updated += 1;
      if (back) {
        reverify += 1;
        await audit(actor, 'vendor', p.id, 'bank_changed', `Bank details of ${p.data.legalName} changed by import; sent back for verification`);
      }
    } else {
      await Vendor.create({ ...toDoc(p.data), status: 'to_verify', source: 'import', createdBy: toId(actor.id) });
      added += 1;
    }
  }
  await audit(actor, 'vendor', null, 'imported', `Imported vendors: ${added} added, ${updated} updated${reverify ? `, ${reverify} sent back for verification` : ''}`);
  return { added, updated, reverify, errors: [] };
}

const INPUT_KEYS = Object.keys(vendorInput.shape);
function pickInput(doc: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of INPUT_KEYS) if (doc[k] !== undefined && doc[k] !== null) out[k] = doc[k];
  // Saved documents store ids and dates as strings after JSON; the form expects these shapes.
  if (Array.isArray(out.documents)) out.documents = (out.documents as { kind: string; fileId: unknown }[]).map((x) => ({ kind: x.kind, fileId: String(x.fileId) }));
  if (Array.isArray(out.tdsRates)) out.tdsRates = (out.tdsRates as { categoryId: unknown; section: string; rate: number }[]).map((r) => ({ ...r, categoryId: r.categoryId ? String(r.categoryId) : null }));
  if (out.usualCategoryId) out.usualCategoryId = String(out.usualCategoryId);
  return out;
}
