import { z } from 'zod';
import { canVerifyVendors } from '@/domain/access';
import { TDS_SECTIONS } from '@/domain/types';
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors';
import { isValidId, toId } from '@/models/common';
import { CostCategory } from '@/models/Masters';
import { ENTITY_TYPES, Vendor, VENDOR_DOC_KINDS, VENDOR_STATUSES } from '@/models/Vendor';
import { audit } from './audit';
import type { Actor } from './context';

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

export const vendorInput = z.object({
  legalName: z.string().trim().min(1, 'Enter the legal name.').max(200),
  gstin: optionalPattern(GSTIN_RE, 'Enter a valid 15-character GSTIN.'),
  pan: optionalPattern(PAN_RE, 'Enter a valid 10-character PAN.'),
  entityType: z.enum(ENTITY_TYPES).default('company'),
  address: z.string().trim().max(500).default(''),
  contactName: z.string().trim().max(100).default(''),
  phone: z.string().trim().max(30).default(''),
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
    })
    .default({ holder: '', account: '', ifsc: '' }),
  termsDays: z.number().int().min(0).max(365).nullable().default(null),
  usualCategoryId: idOrNull,
  msme: z.boolean().default(false),
  documents: z.array(z.object({ kind: z.enum(VENDOR_DOC_KINDS), fileId: z.string().refine(isValidId) })).default([]),
});
export type VendorInput = z.input<typeof vendorInput>;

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
  const doc = await Vendor.create({ ...v, status: 'to_verify', createdBy: toId(actor.id) });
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
  await audit(actor, 'vendor', id, status, `${status === 'blocked' ? 'Blocked' : status === 'verified' ? 'Verified' : 'Reopened'} vendor ${doc.legalName}`);
  return doc.toObject();
}

export async function listVendors(filter: { status?: string; q?: string } = {}) {
  const query: Record<string, unknown> = {};
  if (filter.status && (VENDOR_STATUSES as readonly string[]).includes(filter.status)) query.status = filter.status;
  if (filter.q) {
    const rx = new RegExp(filter.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$or = [{ legalName: rx }, { gstin: rx }];
  }
  return Vendor.find(query).sort({ legalName: 1 }).limit(500).lean();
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

export async function countVendorsToVerify() {
  return Vendor.countDocuments({ status: 'to_verify' });
}

/** Masks all but the last 4 digits of a bank account. */
export const maskAccount = (account: string | null | undefined) => (account ? `•••• ${account.slice(-4)}` : '');
