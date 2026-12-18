import { z } from 'zod';
import { canDecide, canViewBill, hasRole, isActionNeeded, type BillAccessFacts } from '@/domain/access';
import { allocateSplit, checkTotal, type Amounts, type TotalCheck } from '@/domain/billMath';
import type { EnvelopeUsage } from '@/domain/envelope';
import { billToStateWarning, centresOutside } from '@/domain/billedTo';
import { findState } from '@/domain/gstStates';
import { onboardingMissing } from '@/domain/vendorOnboarding';
import { BILL_STATUSES, COMPANIES, type BillStatus, type Company, type Confidence, type Decision } from '@/domain/types';
import { canWithdraw, decide, isEditable, level2Reasons, WorkflowError, type L2Reason } from '@/domain/workflow';
import { parseDate, startOfDay, todayIST } from '@/lib/dates';
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors';
import { isValidId, toId } from '@/models/common';
import { Approval } from '@/models/Approval';
import { Bill, type BillDoc } from '@/models/Bill';
import { CostCategory, CostCentre } from '@/models/Masters';
import { FileObject } from '@/models/Support';
import { User } from '@/models/User';
import { Vendor } from '@/models/Vendor';
import { getApprovalLedger } from './approvals';
import { audit, formatRef, nextSeq } from './audit';
import type { Actor } from './context';
import { readBill, type BillReading } from './extraction';
import { readFileFor } from './files';
import { suggestForBill } from './learning';
import { notifyBill } from './notify';
import { getSettings } from './settings';
import { buildSplit } from './billSplit';
import { tdsPayment } from './tds';
import { NOT_READY_TEXT, notReadyReason } from './payments';
import { addVendorFromBill, canEditVendorDetails } from './vendors';

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

const id = z.string().refine(isValidId, 'Pick one from the list.');
const optId = z
  .union([id, z.literal(''), z.null()])
  .optional()
  .transform((v) => v || null);
const paise = z.number().int().min(0).nullable().default(null);
const dateish = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    const d = parseDate(v);
    if (!d) ctx.addIssue({ code: 'custom', message: 'Enter a valid date.' });
    return d;
  });

export const billInput = z.object({
  vendorId: optId,
  vendorName: z.string().trim().max(200).default(''),
  gstin: z
    .string()
    .default('')
    .transform((s) => s.toUpperCase().replace(/[^0-9A-Z]/g, '')),
  billedTo: z.enum(COMPANIES).nullable().optional(),
  billedToGstin: z
    .string()
    .default('')
    .transform((s) => s.toUpperCase().replace(/[^0-9A-Z]/g, ''))
    .refine((s) => !s || /^\d{2}[A-Z0-9]{13}$/.test(s), 'Enter the 15-character GSTIN.'),
  vendorState: z
    .string()
    .default('')
    .transform((s) => findState(s)?.code ?? ''),
  invoiceNo: z.string().trim().max(60).default(''),
  invoiceDate: dateish,
  billDueDate: dateish,
  amounts: z
    .object({ base: paise, cgst: paise, sgst: paise, igst: paise, total: paise })
    .default({ base: null, cgst: null, sgst: null, igst: null, total: null }),
  categoryId: optId,
  split: z
    .object({
      method: z.enum(['single', 'equal', 'pct', 'amount']).default('single'),
      rows: z.array(z.object({ costCentreId: id, pct: z.number().min(0).max(100).optional(), amount: z.number().int().min(0).optional() })).max(30).default([]),
    })
    .default({ method: 'single', rows: [] }),
  envelope: z.object({ mode: z.enum(['none', 'email', 'po']).default('none'), approvalId: optId }).default({ mode: 'none', approvalId: null }),
  overReason: z.string().trim().max(1000).default(''),
  notes: z.string().trim().max(2000).default(''),
  urgent: z.boolean().default(false),
  billFileId: optId,
  otherFileIds: z.array(id).max(10).default([]),
  /** Details for a vendor that isn't in Kido Payments yet. */
  newVendor: z
    .object({ legalName: z.string().trim().max(200), gstin: z.string().optional(), pan: z.string().optional(), address: z.string().optional(), contactName: z.string().optional(), phone: z.string().optional(), accountsEmail: z.string().optional() })
    .nullable()
    .optional(),
});
export type BillInput = z.input<typeof billInput>;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const sid = (v: unknown) => (v ? String(v) : null);

export function accessFacts(b: Pick<BillDoc, 'requesterId' | 'status' | 'l1ApproverId' | 'l2ApproverId'>): BillAccessFacts {
  return { requesterId: String(b.requesterId), status: b.status as BillStatus, l1ApproverId: sid(b.l1ApproverId), l2ApproverId: sid(b.l2ApproverId) };
}

async function loadBill(billId: string) {
  if (!isValidId(billId)) throw notFound('Bill not found.');
  const bill = await Bill.findById(billId);
  if (!bill) throw notFound('Bill not found.');
  return bill;
}

async function loadVisibleBill(actor: Actor, billId: string) {
  const bill = await loadBill(billId);
  if (!canViewBill(actor, accessFacts(bill))) throw notFound('Bill not found.');
  return bill;
}

function amountsOf(b: { amounts?: Partial<Record<keyof Amounts, number | null>> | null }): Amounts {
  const a = b.amounts ?? {};
  return { base: a.base ?? 0, cgst: a.cgst ?? 0, sgst: a.sgst ?? 0, igst: a.igst ?? 0, total: a.total ?? 0 };
}

function historyEntry(actor: Actor, action: string, extra: Record<string, unknown> = {}) {
  return { at: new Date(), byId: toId(actor.id), byName: actor.name, action, ...extra };
}

/* ------------------------------------------------------------------ */
/* Drafts                                                              */
/* ------------------------------------------------------------------ */

async function assertOwnFiles(actor: Actor, ids: string[], alreadyAttached: string[]) {
  const fresh = ids.filter((f) => !alreadyAttached.includes(f));
  if (fresh.length === 0) return;
  const owned = await FileObject.countDocuments({ _id: { $in: fresh }, uploadedBy: actor.id });
  if (owned !== fresh.length) throw forbidden('Attach files you uploaded.');
}

/** Creates or updates the requester's own draft (or sent-back bill). */
export async function saveDraft(actor: Actor, input: BillInput, billId?: string) {
  if (!hasRole(actor, 'requester')) throw forbidden('Only requesters can upload bills.');
  const data = billInput.parse(input);

  let bill;
  if (billId) {
    bill = await loadBill(billId);
    if (String(bill.requesterId) !== actor.id) throw notFound('Bill not found.');
    if (!isEditable(bill.status as BillStatus)) throw conflict('This bill has been submitted and can’t be changed now.');
  }
  const attached = bill ? [sid(bill.billFileId), ...(bill.otherFileIds ?? []).map(String)].filter(Boolean) as string[] : [];
  await assertOwnFiles(actor, [data.billFileId, ...data.otherFileIds].filter(Boolean) as string[], attached);

  if (data.vendorId && !(await Vendor.exists({ _id: data.vendorId, status: { $ne: 'blocked' } }))) throw badRequest('That vendor can’t be used.');
  if (data.categoryId && !(await CostCategory.exists({ _id: data.categoryId, status: 'active' }))) throw badRequest('Pick an active cost category.');
  const centreIds = [...new Set(data.split.rows.map((r) => r.costCentreId))];
  if (centreIds.length && (await CostCentre.countDocuments({ _id: { $in: centreIds }, status: 'active' })) !== centreIds.length)
    throw badRequest('Pick active cost centres.');
  if (data.envelope.mode !== 'none' && data.envelope.approvalId && !(await Approval.exists({ _id: data.envelope.approvalId, kind: data.envelope.mode })))
    throw badRequest('Pick an approval from the list.');

  const split = buildSplit(data.amounts.total ?? 0, data.split);

  const fields = {
    vendorId: data.vendorId ? toId(data.vendorId) : undefined,
    vendorName: data.vendorName,
    gstin: data.gstin,
    billedTo: data.billedTo ?? undefined,
    billedToGstin: data.billedToGstin,
    vendorState: data.vendorState,
    invoiceNo: data.invoiceNo,
    invoiceDate: data.invoiceDate ?? undefined,
    billDueDate: data.billDueDate ?? undefined,
    amounts: { base: data.amounts.base, cgst: data.amounts.cgst ?? 0, sgst: data.amounts.sgst ?? 0, igst: data.amounts.igst ?? 0, total: data.amounts.total },
    categoryId: data.categoryId ? toId(data.categoryId) : undefined,
    split,
    envelope: { mode: data.envelope.mode, approvalId: data.envelope.mode !== 'none' && data.envelope.approvalId ? toId(data.envelope.approvalId) : undefined },
    overReason: data.overReason,
    notes: data.notes,
    urgent: data.urgent,
    billFileId: data.billFileId ? toId(data.billFileId) : undefined,
    otherFileIds: data.otherFileIds.map(toId),
  };

  if (bill) {
    bill.set(fields);
    // Unset cleared optional references.
    for (const key of ['vendorId', 'billedTo', 'invoiceDate', 'billDueDate', 'categoryId', 'billFileId'] as const) if (!fields[key]) bill.set(key, undefined);
    if (!fields.envelope.approvalId) bill.set('envelope.approvalId', undefined);
    await bill.save();
  } else {
    const year = new Date().getUTCFullYear();
    const number = formatRef('KB', year, await nextSeq(`KB-${year}`));
    bill = await Bill.create({ ...fields, number, requesterId: toId(actor.id), status: 'draft', history: [historyEntry(actor, 'created')] });
  }
  return bill.toObject();
}

export async function deleteDraft(actor: Actor, billId: string) {
  const bill = await loadBill(billId);
  if (String(bill.requesterId) !== actor.id) throw notFound('Bill not found.');
  if (bill.status !== 'draft') throw conflict('Only drafts can be deleted.');
  await bill.deleteOne();
}

/**
 * A rejected bill: the requester opens it again as a draft to correct and resubmit.
 * It keeps its number and history.
 */
export async function reopenBill(actor: Actor, billId: string) {
  const bill = await loadBill(billId);
  if (String(bill.requesterId) !== actor.id) throw notFound('Bill not found.');
  if (bill.status !== 'rejected') throw conflict('Only a rejected bill can be opened again.');
  bill.history.push(historyEntry(actor, 'reopened', { from: 'rejected', to: 'draft' }));
  bill.status = 'draft';
  bill.l1Note = '';
  await bill.save();
  await audit(actor, 'bill', String(bill._id), 'reopened', `Opened rejected bill ${bill.number} again to correct it`);
  return bill.toObject();
}

/** A new draft with the same details and files as one of the requester's bills (for example a rejected one). */
export async function copyBill(actor: Actor, billId: string) {
  if (!hasRole(actor, 'requester')) throw forbidden('Only requesters can upload bills.');
  const src = await loadBill(billId);
  if (String(src.requesterId) !== actor.id) throw notFound('Bill not found.');
  if (src.status === 'draft') throw conflict('This is still a draft: edit it instead.');
  const year = new Date().getUTCFullYear();
  const number = formatRef('KB', year, await nextSeq(`KB-${year}`));
  const o = src.toObject();
  const copy = await Bill.create({
    number,
    requesterId: o.requesterId,
    status: 'draft',
    vendorId: o.vendorId,
    vendorName: o.vendorName,
    gstin: o.gstin,
    billedTo: o.billedTo,
    billedToGstin: o.billedToGstin,
    vendorState: o.vendorState,
    invoiceNo: o.invoiceNo,
    invoiceDate: o.invoiceDate,
    billDueDate: o.billDueDate,
    amounts: o.amounts,
    read: o.read,
    readAt: o.readAt,
    categoryId: o.categoryId,
    categorySuggestion: o.categorySuggestion,
    split: o.split,
    envelope: o.envelope,
    overReason: o.overReason,
    notes: o.notes,
    urgent: o.urgent,
    billFileId: o.billFileId,
    otherFileIds: o.otherFileIds,
    history: [historyEntry(actor, 'created', { comment: `Copied from ${src.number}` })],
  });
  await audit(actor, 'bill', String(copy._id), 'copied', `Copied ${src.number} to a new draft ${number}`);
  return copy.toObject();
}

/* ------------------------------------------------------------------ */
/* Reading the bill                                                    */
/* ------------------------------------------------------------------ */

export interface ExtractResult {
  reading: BillReading;
  vendor: { id: string; legalName: string; status: string } | null;
  suggestion: { categoryId: string; confidence: Confidence; source: string } | null;
}

/** Reads the uploaded bill with Gemini, matches the vendor and suggests a category. */
export async function extractBill(actor: Actor, billId: string): Promise<ExtractResult> {
  const bill = await loadBill(billId);
  if (String(bill.requesterId) !== actor.id || !isEditable(bill.status as BillStatus)) throw notFound('Bill not found.');
  if (!bill.billFileId) throw badRequest('Upload the bill first.');
  const file = await readFileFor(actor, String(bill.billFileId));
  const categories = await CostCategory.find({ status: 'active' }).select('code name description').lean();
  const reading = await readBill(file, categories.map((c) => c.name));

  const vendor = reading.gstin.value ? await Vendor.findOne({ gstin: reading.gstin.value, status: { $ne: 'blocked' } }).lean() : null;
  const suggestion = await suggestForBill({ vendor, reading, categories });

  bill.read = reading;
  bill.readAt = new Date();
  bill.categorySuggestion = suggestion ? { categoryId: toId(suggestion.categoryId), confidence: suggestion.confidence, source: suggestion.source } : undefined;
  await bill.save();
  return { reading, vendor: vendor ? { id: String(vendor._id), legalName: vendor.legalName, status: vendor.status as string } : null, suggestion };
}

/* ------------------------------------------------------------------ */
/* Checks                                                              */
/* ------------------------------------------------------------------ */

export interface BillChecks {
  total: TotalCheck | null;
  vendor: { kind: 'matched'; id: string; legalName: string; status: string } | { kind: 'new'; legalName: string } | { kind: 'none' };
  duplicates: { id: string; number: string; status: BillStatus }[];
  envelope: { usage: EnvelopeUsage; ref: string; kind: string } | null;
  totalEdited: boolean;
  l2Reasons: L2Reason[];
  split: { ok: boolean; allocated: number; left: number; pctTotal: number };
  /** Who the bill is billed to; cost centres from the other company; a Bill To state mismatch. */
  billedTo: { company: Company | null; outside: string[]; stateWarning: string | null };
  /** Why the bill can’t be submitted yet; empty when it can. */
  blockers: string[];
}

export async function checkBill(bill: BillDoc): Promise<BillChecks> {
  const settings = await getSettings();
  const a = bill.amounts ?? {};
  const haveAmounts = a.base != null && a.total != null;
  const total = haveAmounts ? checkTotal(amountsOf(bill)) : null;

  let vendor: BillChecks['vendor'] = { kind: 'none' };
  const v = bill.vendorId ? await Vendor.findById(bill.vendorId).select('legalName status').lean() : bill.gstin ? await Vendor.findOne({ gstin: bill.gstin }).select('legalName status').lean() : null;
  if (v) vendor = { kind: 'matched', id: String(v._id), legalName: v.legalName, status: v.status as string };
  else if (bill.vendorName) vendor = { kind: 'new', legalName: bill.vendorName };

  const duplicates: BillChecks['duplicates'] = [];
  if (bill.invoiceNo && (v || bill.gstin)) {
    const rx = new RegExp(`^\\s*${bill.invoiceNo.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
    const others = await Bill.find({
      _id: { $ne: bill._id },
      invoiceNo: rx,
      status: { $nin: ['draft', 'rejected'] },
      $or: [...(v ? [{ vendorId: v._id }] : []), ...(bill.gstin ? [{ gstin: bill.gstin }] : [])],
    })
      .select('number status')
      .lean();
    duplicates.push(...others.map((o) => ({ id: String(o._id), number: o.number, status: o.status as BillStatus })));
  }

  let envelope: BillChecks['envelope'] = null;
  if (bill.envelope?.mode && bill.envelope.mode !== 'none' && bill.envelope.approvalId) {
    const ledger = await getApprovalLedger(String(bill.envelope.approvalId), { id: String(bill._id), total: a.total ?? 0 }).catch(() => null);
    if (ledger) envelope = { usage: ledger.usage, ref: ledger.approval.ref, kind: ledger.approval.kind };
  }

  const readTotal = (bill.read as BillReading | null)?.total?.value;
  const totalEdited = Boolean(readTotal != null && a.total != null && readTotal !== a.total);
  const l2 = level2Reasons({ total: a.total ?? 0, totalEdited, envelopeOverBy: envelope?.usage.overBy ?? 0 }, settings.rules);

  const rows = bill.split?.rows ?? [];
  const method = (bill.split?.method ?? 'single') as 'single' | 'equal' | 'pct' | 'amount';
  const splitResult =
    method === 'single'
      ? { ok: rows.length === 1, allocated: rows.length ? (a.total ?? 0) : 0, left: rows.length ? 0 : (a.total ?? 0), pctTotal: rows.length ? 100 : 0 }
      : allocateSplit(a.total ?? 0, method, rows.map((r) => ({ costCentreId: String(r.costCentreId), pct: r.pct ?? 0, amount: r.amount ?? 0 })));

  const company = (bill.billedTo ?? null) as Company | null;
  const rowCentres = rows.length ? await CostCentre.find({ _id: { $in: rows.map((r) => r.costCentreId) } }).select('name company').lean() : [];
  const read = bill.read as BillReading | null;
  const billedTo = {
    company,
    outside: centresOutside(company, rowCentres.map((c) => ({ name: c.name, company: c.company }))),
    stateWarning: billToStateWarning(bill.billedToGstin, read?.billedToState?.value ?? null),
  };

  const blockers: string[] = [];
  if (!bill.billFileId) blockers.push('Upload the bill.');
  if (vendor.kind === 'none') blockers.push('Add the vendor.');
  if (vendor.kind === 'matched' && vendor.status === 'blocked') blockers.push('This vendor is blocked. Talk to Finance.');
  if (!company) blockers.push('Say whether the bill is billed to Kid-O or Amelio.');
  if (!bill.invoiceNo) blockers.push('Add the invoice number.');
  if (!bill.invoiceDate) blockers.push('Add the invoice date.');
  if (!haveAmounts) blockers.push('Add the base amount and total.');
  else if (total && !total.matches) blockers.push('Base + GST doesn’t match the bill total.');
  if (!bill.categoryId) blockers.push('Pick a cost category.');
  if (!splitResult.ok) blockers.push(rows.length === 0 ? 'Pick the cost centre.' : 'Allocate the full bill total across cost centres.');
  if (bill.envelope?.mode !== 'none' && !bill.envelope?.approvalId) blockers.push('Pick or attach the earlier approval.');
  if (envelope && envelope.usage.overBy > 0 && !bill.overReason) blockers.push('Say why it’s over the approved amount.');
  if (duplicates.length && settings.rules.blockDuplicates) blockers.push(`This invoice was already submitted as ${duplicates.map((d) => d.number).join(', ')}.`);

  return { total, vendor, duplicates, envelope, totalEdited, l2Reasons: l2, split: { ok: splitResult.ok, allocated: splitResult.allocated, left: splitResult.left, pctTotal: splitResult.pctTotal }, billedTo, blockers };
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

export async function submitBill(actor: Actor, billId: string) {
  const bill = await loadBill(billId);
  if (String(bill.requesterId) !== actor.id) throw notFound('Bill not found.');
  if (!isEditable(bill.status as BillStatus)) throw conflict('This bill has already been submitted.');
  const me = await User.findById(actor.id).lean();
  if (!me?.l1ApproverId || !me.l2ApproverId) throw badRequest('Your approvers aren’t set up yet. Ask your admin.');

  const checks = await checkBill(bill.toObject() as BillDoc);
  if (checks.blockers.length) throw badRequest(checks.blockers.join(' '), { blockers: checks.blockers });

  let newVendorId: string | null = null;
  if (checks.vendor.kind === 'new') {
    const vendor = await addVendorFromBill(actor, { legalName: bill.vendorName ?? '', gstin: bill.gstin ?? '' });
    bill.vendorId = vendor._id;
    if (vendor.status === 'to_verify') newVendorId = String(vendor._id);
  } else if (checks.vendor.kind === 'matched' && !bill.vendorId) {
    bill.vendorId = toId(checks.vendor.id);
  }
  const vendor = await Vendor.findById(bill.vendorId).select('legalName').lean();
  if (vendor) bill.vendorName = vendor.legalName;

  const from = bill.status;
  bill.l1ApproverId = me.l1ApproverId;
  bill.l2ApproverId = me.l2ApproverId;
  bill.needsL2 = checks.l2Reasons.length > 0;
  bill.l2Reasons = checks.l2Reasons;
  bill.status = 'awaiting_l1';
  bill.submittedAt = new Date();
  bill.history.push(historyEntry(actor, from === 'sent_back' ? 'resubmitted' : 'submitted', { from, to: 'awaiting_l1' }));
  await bill.save();
  await audit(actor, 'bill', String(bill._id), 'submitted', `Submitted ${bill.number}`);
  await notifyBill('submitted', bill.toObject(), { actorName: actor.name });
  // A vendor added from this bill: the requester goes on to its onboarding form.
  return { ...bill.toObject(), newVendorId };
}

export async function withdrawBill(actor: Actor, billId: string, reason = '') {
  const bill = await loadBill(billId);
  if (String(bill.requesterId) !== actor.id) throw notFound('Bill not found.');
  if (!canWithdraw(bill.status as BillStatus)) throw conflict('You can only withdraw a bill before Level 1 approves it.');
  bill.history.push(historyEntry(actor, 'withdrawn', { from: bill.status, to: 'draft', comment: reason || undefined }));
  bill.status = 'draft';
  await bill.save();
  await audit(actor, 'bill', String(bill._id), 'withdrawn', `Withdrew ${bill.number}`);
  return bill.toObject();
}

export const decisionInput = z.object({
  decision: z.enum(['approve', 'send_back', 'reject']),
  comment: z.string().trim().max(2000).default(''),
  reasons: z.array(z.string().max(60)).max(10).default([]),
  categoryId: optId,
});

export async function decideBill(actor: Actor, billId: string, input: z.input<typeof decisionInput>) {
  const d = decisionInput.parse(input);
  const bill = await loadVisibleBill(actor, billId);
  if (!canDecide(actor, accessFacts(bill))) throw forbidden('This bill isn’t waiting for your decision.');

  let outcome;
  try {
    outcome = decide(bill.status as BillStatus, d.decision as Decision, Boolean(bill.needsL2));
  } catch (err) {
    if (err instanceof WorkflowError) throw conflict(err.message);
    throw err;
  }
  if (outcome.needsComment && !d.comment && d.reasons.length === 0) {
    throw badRequest(d.decision === 'approve' ? 'Add a note for the Level 2 approver.' : 'Say why, so the requester knows what to fix.');
  }

  if (d.categoryId && d.categoryId !== sid(bill.categoryId)) {
    if (!(await CostCategory.exists({ _id: d.categoryId, status: 'active' }))) throw badRequest('Pick an active cost category.');
    bill.history.push(historyEntry(actor, 'category_changed', { from: sid(bill.categoryId) ?? '', to: d.categoryId }));
    bill.categoryId = toId(d.categoryId);
    bill.categoryChangedById = toId(actor.id);
    bill.categoryChangedByName = actor.name;
  }

  const from = bill.status as BillStatus;
  const comment = [d.reasons.join(', '), d.comment].filter(Boolean).join(' — ');
  if (from === 'awaiting_l1' && outcome.next === 'awaiting_l2') bill.l1Note = comment;
  bill.status = outcome.next;
  bill.history.push(historyEntry(actor, d.decision === 'approve' ? (from === 'awaiting_l1' ? 'approved_l1' : 'approved_l2') : d.decision, { from, to: outcome.next, comment: comment || undefined, reasons: d.reasons.length ? d.reasons : undefined }));
  if (outcome.next === 'awaiting_finance') await prepareForPayment(bill);
  await bill.save();
  await audit(actor, 'bill', String(bill._id), d.decision, `${d.decision === 'approve' ? 'Approved' : d.decision === 'reject' ? 'Rejected' : 'Sent back'} ${bill.number}`);

  const event = outcome.next === 'awaiting_l2' ? 'needs_l2' : outcome.next === 'awaiting_finance' ? 'to_finance' : outcome.next === 'sent_back' ? 'sent_back' : 'rejected';
  await notifyBill(event, bill.toObject(), { actorName: actor.name, comment });
  return bill.toObject();
}

/** After final approval: due date, the proposed payment run, and TDS if the vendor is already verified. */
async function prepareForPayment(bill: InstanceType<typeof Bill>) {
  const { dueDateFor, upcomingRunDates, assignRun } = await import('@/domain/paymentRuns');
  const settings = await getSettings();
  const vendor = bill.vendorId ? await Vendor.findById(bill.vendorId).lean() : null;
  const due = dueDateFor({
    billDueDate: bill.billDueDate ?? null,
    invoiceDate: bill.invoiceDate ?? null,
    vendorTermsDays: vendor?.termsDays ?? null,
    defaultTermsDays: settings.defaultTermsDays,
    submittedAt: bill.submittedAt ?? new Date(),
  });
  const today = todayIST();
  const runs = upcomingRunDates(settings.schedule, startOfDay(new Date(today.getTime() + settings.cutOffDays * 86_400_000)));
  bill.dueDate = due;
  bill.payment = {
    ...(bill.payment ?? {}),
    runDate: assignRun(runs, { dueDate: due, urgent: Boolean(bill.urgent), today }) ?? undefined,
    ...tdsPayment(vendor, bill),
  } as NonNullable<typeof bill.payment>;
}

/* ------------------------------------------------------------------ */
/* Reading lists and details                                           */
/* ------------------------------------------------------------------ */

export const listInput = z.object({
  status: z.enum(BILL_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  requesterId: optId,
  mine: z.coerce.boolean().optional(),
  myDecisions: z.coerce.boolean().optional(),
  /** The All Bills tiles. */
  view: z.enum(['drafts', 'action', 'process', 'paid_month']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(5).max(100).default(20),
});

/** The bills this person may see, as a Mongo filter. */
function visibleFilter(actor: Actor): Record<string, unknown> {
  const me = toId(actor.id);
  const or: Record<string, unknown>[] = [{ requesterId: me }];
  if (hasRole(actor, 'finance')) or.push({ status: { $ne: 'draft' } });
  if (hasRole(actor, 'approver_l1') || hasRole(actor, 'approver_l2')) {
    or.push({ status: { $ne: 'draft' }, $or: [{ l1ApproverId: me }, { l2ApproverId: me }] });
  }
  return { $or: or };
}

export async function listBills(actor: Actor, input: z.input<typeof listInput> = {}) {
  const f = listInput.parse(input);
  const and: Record<string, unknown>[] = [visibleFilter(actor)];
  if (f.status) and.push({ status: f.status });
  if (f.mine) and.push({ requesterId: toId(actor.id) });
  if (f.view === 'drafts') and.push({ requesterId: toId(actor.id), status: 'draft' });
  if (f.view === 'process') and.push({ status: { $in: ['awaiting_l1', 'awaiting_l2', 'awaiting_finance', 'scheduled'] } });
  if (f.view === 'paid_month') {
    const now = new Date();
    and.push({ status: 'paid', 'payment.paidAt': { $gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) } });
  }
  if (f.myDecisions) and.push({ history: { $elemMatch: { byId: toId(actor.id), action: { $in: ['approved_l1', 'approved_l2', 'send_back', 'reject'] } } } });
  if (f.requesterId && (hasRole(actor, 'finance') || hasRole(actor, 'approver_l1') || hasRole(actor, 'approver_l2'))) and.push({ requesterId: toId(f.requesterId) });
  if (f.from || f.to) and.push({ invoiceDate: { ...(f.from ? { $gte: startOfDay(f.from) } : {}), ...(f.to ? { $lte: startOfDay(f.to) } : {}) } });
  if (f.q) {
    const rx = new RegExp(f.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    and.push({ $or: [{ number: rx }, { vendorName: rx }, { invoiceNo: rx }, { gstin: rx }] });
  }
  const query = { $and: and };
  const all = await Bill.find(query)
    .select('number requesterId status vendorName invoiceNo invoiceDate amounts envelope l1ApproverId l2ApproverId urgent submittedAt updatedAt payment.paidAt payment.runDate')
    .sort({ updatedAt: -1 })
    .limit(2000)
    .lean();

  // Rows that need this person's action go to the top.
  let withFlag = all.map((b) => ({ b, action: isActionNeeded(actor, accessFacts(b as BillDoc)) }));
  if (f.view === 'action') withFlag = withFlag.filter((x) => x.action);
  withFlag.sort((x, y) => Number(y.action) - Number(x.action));
  const total = withFlag.length;
  const pageRows = withFlag.slice((f.page - 1) * f.pageSize, f.page * f.pageSize);

  const userIds = [...new Set(pageRows.flatMap(({ b }) => [b.requesterId, b.l1ApproverId, b.l2ApproverId].filter(Boolean).map(String)))];
  const users = new Map((await User.find({ _id: { $in: userIds } }).select('name').lean()).map((u) => [String(u._id), u.name]));
  const approvalIds = pageRows.map(({ b }) => b.envelope?.approvalId).filter(Boolean);
  const approvals = new Map((await Approval.find({ _id: { $in: approvalIds } }).select('ref kind').lean()).map((a) => [String(a._id), a.ref]));

  return {
    total,
    page: f.page,
    pageSize: f.pageSize,
    rows: pageRows.map(({ b, action }) => ({
      id: String(b._id),
      number: b.number,
      requester: users.get(String(b.requesterId)) ?? '',
      requesterId: String(b.requesterId),
      vendorName: b.vendorName ?? '',
      invoiceNo: b.invoiceNo ?? '',
      invoiceDate: b.invoiceDate ?? null,
      approvalRef: b.envelope?.approvalId ? (approvals.get(String(b.envelope.approvalId)) ?? '') : '',
      base: b.amounts?.base ?? null,
      total: b.amounts?.total ?? null,
      status: b.status as BillStatus,
      urgent: Boolean(b.urgent),
      inQueueWith: queueWith(b, users),
      actionNeeded: action,
      updatedAt: b.updatedAt,
    })),
  };
}

function queueWith(b: { status?: string | null; l1ApproverId?: unknown; l2ApproverId?: unknown; requesterId: unknown }, users: Map<string, string>): string {
  switch (b.status) {
    case 'awaiting_l1':
      return users.get(String(b.l1ApproverId)) ?? 'Level 1';
    case 'awaiting_l2':
      return users.get(String(b.l2ApproverId)) ?? 'Level 2';
    case 'awaiting_finance':
    case 'scheduled':
      return 'Finance';
    case 'draft':
    case 'sent_back':
      return users.get(String(b.requesterId)) ?? 'Requester';
    default:
      return '—';
  }
}

/** Counts for the All Bills tiles and the home page. */
export async function billCounts(actor: Actor) {
  const me = toId(actor.id);
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const [drafts, sentBack, inProcess, waitingForMe, urgentForMe, paidThisMonth, financeWaiting, scheduled] = await Promise.all([
    Bill.countDocuments({ requesterId: me, status: 'draft' }),
    Bill.countDocuments({ requesterId: me, status: 'sent_back' }),
    Bill.countDocuments({ requesterId: me, status: { $in: ['awaiting_l1', 'awaiting_l2', 'awaiting_finance', 'scheduled'] } }),
    Bill.countDocuments(waitingFor(actor)),
    Bill.countDocuments({ ...waitingFor(actor), urgent: true }),
    Bill.countDocuments({ ...visibleFilter(actor), status: 'paid', 'payment.paidAt': { $gte: monthStart } }),
    hasRole(actor, 'finance') ? Bill.countDocuments({ status: 'awaiting_finance' }) : 0,
    hasRole(actor, 'finance') ? Bill.countDocuments({ status: 'scheduled' }) : 0,
  ]);
  const financeUrgent = hasRole(actor, 'finance') ? await Bill.countDocuments({ status: { $in: ['awaiting_finance', 'scheduled'] }, urgent: true }) : 0;
  return { drafts, sentBack, inProcess, waitingForMe, urgentForMe, paidThisMonth, financeWaiting, scheduled, financeUrgent, actionNeeded: sentBack + waitingForMe + financeWaiting };
}

/** Bills waiting for this approver's decision: not their own, unless they may approve their own. */
function waitingFor(actor: Actor) {
  const me = toId(actor.id);
  return { $or: [{ status: 'awaiting_l1', l1ApproverId: me }, { status: 'awaiting_l2', l2ApproverId: me }], ...(actor.selfApproval ? {} : { requesterId: { $ne: me } }) };
}

/** Bills waiting for this approver, for the Review page. */
export async function approvalQueue(actor: Actor) {
  const bills = await Bill.find(waitingFor(actor))
    .select('number requesterId status vendorName amounts envelope urgent submittedAt l2Reasons')
    .sort({ urgent: -1, submittedAt: 1 })
    .lean();
  const users = new Map((await User.find({ _id: { $in: bills.map((b) => b.requesterId) } }).select('name').lean()).map((u) => [String(u._id), u.name]));
  const approvals = new Map((await Approval.find({ _id: { $in: bills.map((b) => b.envelope?.approvalId).filter(Boolean) } }).lean()).map((a) => [String(a._id), a]));
  return bills.map((b) => {
    const a = b.envelope?.approvalId ? approvals.get(String(b.envelope.approvalId)) : undefined;
    return {
      id: String(b._id),
      number: b.number,
      requester: users.get(String(b.requesterId)) ?? '',
      status: b.status as BillStatus,
      vendorName: b.vendorName ?? '',
      total: b.amounts?.total ?? 0,
      urgent: Boolean(b.urgent),
      submittedAt: b.submittedAt ?? null,
      envelope: a ? { id: String(a._id), kind: a.kind, ref: a.ref, purpose: a.purpose ?? '', amount: a.amount } : null,
    };
  });
}

/** Everything the bill page needs, with ids turned into names. */
export async function getBillDetail(actor: Actor, billId: string) {
  const bill = (await loadVisibleBill(actor, billId)).toObject() as BillDoc;
  const checks = await checkBill(bill);
  const userIds = [bill.requesterId, bill.l1ApproverId, bill.l2ApproverId].filter(Boolean);
  const users = new Map((await User.find({ _id: { $in: userIds } }).select('name email').lean()).map((u) => [String(u._id), u]));
  const centreIds = (bill.split?.rows ?? []).map((r) => r.costCentreId);
  const centres = new Map((await CostCentre.find({ _id: { $in: centreIds } }).select('code name').lean()).map((c) => [String(c._id), c]));
  const catIds = [bill.categoryId, bill.categorySuggestion?.categoryId].filter(Boolean);
  const cats = new Map((await CostCategory.find({ _id: { $in: catIds } }).select('code name').lean()).map((c) => [String(c._id), c]));
  const fileIds = [bill.billFileId, ...(bill.otherFileIds ?? [])].filter(Boolean);
  const files = await FileObject.find({ _id: { $in: fileIds } }).select('name contentType size').lean();
  const vendor = bill.vendorId ? await Vendor.findById(bill.vendorId).lean() : null;
  const ledger = bill.envelope?.approvalId ? await getApprovalLedger(String(bill.envelope.approvalId), { id: String(bill._id), total: bill.amounts?.total ?? 0 }).catch(() => null) : null;
  const facts = accessFacts(bill);
  const isRequester = facts.requesterId === actor.id;

  return {
    bill: JSON.parse(JSON.stringify(bill)) as Record<string, unknown>,
    checks,
    requester: users.get(String(bill.requesterId))?.name ?? '',
    l1Approver: bill.l1ApproverId ? (users.get(String(bill.l1ApproverId))?.name ?? '') : '',
    l2Approver: bill.l2ApproverId ? (users.get(String(bill.l2ApproverId))?.name ?? '') : '',
    centres: (bill.split?.rows ?? []).map((r) => ({ id: String(r.costCentreId), code: centres.get(String(r.costCentreId))?.code ?? '', name: centres.get(String(r.costCentreId))?.name ?? '', pct: r.pct ?? 0, amount: r.amount ?? 0 })),
    category: bill.categoryId ? { id: String(bill.categoryId), ...pickName(cats.get(String(bill.categoryId))) } : null,
    suggestedCategory: bill.categorySuggestion?.categoryId ? { id: String(bill.categorySuggestion.categoryId), confidence: bill.categorySuggestion.confidence, ...pickName(cats.get(String(bill.categorySuggestion.categoryId))) } : null,
    files: files.map((f) => ({ id: String(f._id), name: f.name, contentType: f.contentType, size: f.size, isBill: String(f._id) === sid(bill.billFileId) })),
    vendor: vendor
      ? {
          id: String(vendor._id),
          legalName: vendor.legalName,
          gstin: vendor.gstin ?? '',
          status: vendor.status as string,
          bankLast4: hasRole(actor, 'finance') ? (vendor.bank?.account ?? '').slice(-4) : '',
          bankHolder: hasRole(actor, 'finance') ? (vendor.bank?.holder ?? '') : '',
          canEditDetails: vendor.status === 'to_verify' && (await canEditVendorDetails(actor, vendor)),
          missing: vendor.status === 'to_verify' ? onboardingMissing(vendor).length : 0,
          /** Why this approved bill isn't in a payment run yet. */
          hold: ['awaiting_finance', 'scheduled'].includes(facts.status) ? (NOT_READY_TEXT[notReadyReason(vendor, bill.billedTo as Company | undefined) ?? ('' as never)] ?? null) : null,
        }
      : null,
    ledger: ledger ? { approval: { id: String(ledger.approval._id), kind: ledger.approval.kind, ref: ledger.approval.ref, amount: ledger.approval.amount, approvedBy: ledger.approval.approvedBy ?? '', purpose: ledger.approval.purpose ?? '', fileIds: ((ledger.approval.fileIds ?? []) as unknown[]).map((f) => String(f)) as string[] }, usage: ledger.usage, bills: ledger.bills } : null,
    can: {
      edit: isRequester && isEditable(facts.status),
      withdraw: isRequester && canWithdraw(facts.status),
      reopen: isRequester && facts.status === 'rejected',
      copy: isRequester && facts.status !== 'draft' && hasRole(actor, 'requester'),
      financeEdit: hasRole(actor, 'finance') && facts.status === 'awaiting_finance',
      decide: canDecide(actor, facts),
      finance: hasRole(actor, 'finance') && ['awaiting_finance', 'scheduled', 'paid'].includes(facts.status),
    },
  };
}

const pickName = (c?: { code: string; name: string }) => ({ code: c?.code ?? '', name: c?.name ?? '' });
