import { z } from 'zod';
import { envelopeUsage, type EnvelopeUsage } from '@/domain/envelope';
import type { BillStatus } from '@/domain/types';
import { conflict, forbidden, notFound } from '@/lib/errors';
import { isValidId, toId } from '@/models/common';
import { Approval } from '@/models/Approval';
import { Bill } from '@/models/Bill';
import { FileObject } from '@/models/Support';
import { audit, formatRef, nextSeq } from './audit';
import type { Actor } from './context';

export const approvalInput = z
  .object({
    kind: z.enum(['email', 'po']),
    ref: z.string().trim().max(60).default(''),
    amount: z.number().int().positive('Enter the approved amount.'),
    approvedBy: z.string().trim().max(120).default(''),
    approvedOn: z.coerce.date().nullable().default(null),
    purpose: z.string().trim().max(300).default(''),
    vendorId: z
      .union([z.string().refine(isValidId), z.literal(''), z.null()])
      .optional()
      .transform((v) => v || null),
    vendorName: z.string().trim().max(200).default(''),
    fileIds: z.array(z.string().refine(isValidId)).min(1, 'Attach the approval email or PO.').max(5),
  })
  .superRefine((a, ctx) => {
    if (a.kind === 'po' && !a.ref) ctx.addIssue({ code: 'custom', path: ['ref'], message: 'Enter the PO number.' });
    if (a.kind === 'email' && !a.approvedBy) ctx.addIssue({ code: 'custom', path: ['approvedBy'], message: 'Enter who approved it.' });
  });
export type ApprovalInput = z.input<typeof approvalInput>;

export async function createApproval(actor: Actor, input: ApprovalInput) {
  if (!actor.roles.includes('requester') && !actor.roles.includes('finance')) throw forbidden();
  const a = approvalInput.parse(input);
  // Only attach files the person uploaded themselves.
  const owned = await FileObject.countDocuments({ _id: { $in: a.fileIds }, uploadedBy: actor.id });
  if (owned !== a.fileIds.length) throw forbidden('Attach files you uploaded.');
  let ref = a.ref.toUpperCase();
  if (a.kind === 'email') {
    ref = formatRef('EA', new Date().getUTCFullYear(), await nextSeq(`EA-${new Date().getUTCFullYear()}`));
  } else if (await Approval.exists({ kind: 'po', ref })) {
    throw conflict(`PO ${ref} is already in Kido Payments. Pick it from the list instead.`);
  }
  const doc = await Approval.create({
    ...a,
    ref,
    vendorId: a.vendorId ? toId(a.vendorId) : undefined,
    approvedOn: a.approvedOn ?? undefined,
    fileIds: a.fileIds.map(toId),
    createdBy: toId(actor.id),
  });
  await audit(actor, 'approval', String(doc._id), 'added', `Added ${a.kind === 'po' ? 'PO' : 'email approval'} ${ref} for ${a.amount / 100} rupees`);
  return doc.toObject();
}

async function billsAgainst(approvalIds: unknown[]) {
  return Bill.find({ 'envelope.approvalId': { $in: approvalIds } })
    .select('number status amounts.total envelope.approvalId vendorName requesterId submittedAt payment.paidAt')
    .lean();
}

export interface ApprovalSummary {
  id: string;
  kind: 'email' | 'po';
  ref: string;
  amount: number;
  approvedBy: string;
  approvedOn: Date | null;
  purpose: string;
  vendorName: string;
  usage: EnvelopeUsage;
}

/** Open approvals with how much is used, for the picker on a bill. */
export async function listApprovals(opts: { kind?: 'email' | 'po'; q?: string; forBill?: { id?: string; total: number } } = {}): Promise<ApprovalSummary[]> {
  const query: Record<string, unknown> = { status: 'open' };
  if (opts.kind) query.kind = opts.kind;
  if (opts.q) {
    const rx = new RegExp(opts.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$or = [{ ref: rx }, { purpose: rx }, { vendorName: rx }, { approvedBy: rx }];
  }
  const approvals = await Approval.find(query).sort({ createdAt: -1 }).limit(200).lean();
  const bills = await billsAgainst(approvals.map((a) => a._id));
  return approvals.map((a) => {
    const mine = bills
      .filter((b) => String(b.envelope?.approvalId) === String(a._id))
      .map((b) => ({ id: String(b._id), status: b.status as BillStatus, total: b.amounts?.total ?? 0 }));
    return {
      id: String(a._id),
      kind: a.kind as 'email' | 'po',
      ref: a.ref,
      amount: a.amount,
      approvedBy: a.approvedBy ?? '',
      approvedOn: a.approvedOn ?? null,
      purpose: a.purpose ?? '',
      vendorName: a.vendorName ?? '',
      usage: envelopeUsage(a.amount, mine, opts.forBill),
    };
  });
}

/** One approval with every bill charged against it. */
export async function getApprovalLedger(id: string, current?: { id?: string; total: number }) {
  if (!isValidId(id)) throw notFound('Approval not found.');
  const a = await Approval.findById(id).lean();
  if (!a) throw notFound('Approval not found.');
  const bills = await billsAgainst([a._id]);
  const usage = envelopeUsage(
    a.amount,
    bills.map((b) => ({ id: String(b._id), status: b.status as BillStatus, total: b.amounts?.total ?? 0 })),
    current,
  );
  return {
    approval: a,
    usage,
    bills: bills
      .filter((b) => !['draft'].includes(b.status as string))
      .map((b) => ({ id: String(b._id), number: b.number, status: b.status as BillStatus, total: b.amounts?.total ?? 0, vendorName: b.vendorName ?? '', submittedAt: b.submittedAt ?? null })),
  };
}
