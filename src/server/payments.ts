import { z } from 'zod';
import { bankFileRows, centreLabel, paymentDetail, type BankPayment } from '@/domain/bankFile';
import { allocateSplit, checkTotal, gstOf, netPayable, tdsAmount } from '@/domain/billMath';
import { formatINR } from '@/lib/money';
import { upcomingRunDates } from '@/domain/paymentRuns';
import { COMPANIES, COMPANY_LABELS, TDS_SECTIONS, type Company } from '@/domain/types';
import { config } from '@/lib/config';
import { isSameDay, startOfDay, toISODate, todayIST } from '@/lib/dates';
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors';
import { writeXlsx } from '@/lib/xlsx';
import { isValidId, toId } from '@/models/common';
import { Bill } from '@/models/Bill';
import { CostCategory, CostCentre } from '@/models/Masters';
import { User } from '@/models/User';
import { Vendor } from '@/models/Vendor';
import { audit } from './audit';
import type { Actor } from './context';
import { learnFromPaidBills } from './learning';
import { notifyBill } from './notify';
import { getSettings } from './settings';
import { buildSplit } from './billSplit';
import { amountsOf, tdsPayment } from './tds';
import { zohoOn } from './zoho';

function assertFinance(actor: Actor) {
  if (!actor.roles.includes('finance')) throw forbidden();
}

export type NotReadyReason =
  'vendor_not_verified' | 'bank_missing' | 'vendor_blocked' | 'billed_to_missing' | 'vendor_not_in_zoho';
export const NOT_READY_TEXT: Record<NotReadyReason, string> = {
  vendor_not_verified: 'Vendor to verify',
  bank_missing: 'Vendor to verify · bank details not available',
  vendor_blocked: 'Vendor blocked',
  billed_to_missing: 'Billed To not set',
  vendor_not_in_zoho: 'Vendor not in Zoho Books yet',
};

/** Why an approved bill can't be paid yet, or null when it can. */
export function notReadyReason(
  v:
    | {
        status?: string | null;
        bank?: { account?: string | null; ifsc?: string | null } | null;
        zoho?: Partial<Record<Company, { contactId?: string } | null>> | null;
      }
    | null
    | undefined,
  billedTo: Company | null | undefined,
): NotReadyReason | null {
  if (v?.status === 'blocked') return 'vendor_blocked';
  if (!v || !v.bank?.account || !v.bank?.ifsc) return 'bank_missing';
  if (v.status !== 'verified') return 'vendor_not_verified';
  if (!billedTo) return 'billed_to_missing';
  if (zohoOn(billedTo) && !v.zoho?.[billedTo]?.contactId) return 'vendor_not_in_zoho';
  return null;
}

export interface RunRow {
  id: string;
  number: string;
  status: string;
  urgent: boolean;
  vendorId: string | null;
  vendorName: string;
  centre: string;
  dueDate: Date | null;
  overdue: boolean;
  category: string;
  categoryChangedBy: string;
  base: number;
  gst: number;
  total: number;
  /** False until the vendor is verified (or Finance sets TDS on the bill). */
  tdsSet: boolean;
  tdsSection: string;
  tdsRate: number;
  tdsAmount: number;
  net: number;
  utr: string;
  runDate: Date | null;
  notReady: NotReadyReason | null;
  billedTo: Company | null;
  /** Booked in Zoho Books. */
  zohoBooked: boolean;
}

/** Bills approved for payment, grouped by run date, for the Finance payment run page. */
export async function paymentRunOverview(actor: Actor, runDateInput?: string | Date | null) {
  assertFinance(actor);
  const settings = await getSettings();
  const today = todayIST();
  const bills = await Bill.find({ status: { $in: ['awaiting_finance', 'scheduled'] } })
    .select(
      'number status urgent vendorId vendorName billedTo split amounts categoryId categoryChangedByName dueDate payment zoho',
    )
    .sort({ urgent: -1, dueDate: 1 })
    .lean();

  const vendorIds = [...new Set(bills.map((b) => String(b.vendorId)).filter((v) => v !== 'undefined'))];
  const vendors = new Map(
    (
      await Vendor.find({ _id: { $in: vendorIds } })
        .select('legalName status bank zoho')
        .lean()
    ).map((v) => [String(v._id), v]),
  );
  const centreIds = bills.flatMap((b) =>
    (b.split?.rows ?? []).map((r: { costCentreId: unknown }) => r.costCentreId),
  );
  const centres = new Map(
    (
      await CostCentre.find({ _id: { $in: centreIds } })
        .select('code name')
        .lean()
    ).map((c) => [String(c._id), c.name]),
  );
  const cats = new Map(
    (
      await CostCategory.find({ _id: { $in: bills.map((b) => b.categoryId).filter(Boolean) } })
        .select('name')
        .lean()
    ).map((c) => [String(c._id), c.name]),
  );

  const rows: RunRow[] = bills.map((b) => {
    const v = b.vendorId ? vendors.get(String(b.vendorId)) : undefined;
    const a = amountsOf(b.amounts);
    const notReady = notReadyReason(v, b.billedTo as Company | undefined);
    const centreRows = b.split?.rows ?? [];
    return {
      id: String(b._id),
      number: b.number,
      status: b.status as string,
      urgent: Boolean(b.urgent),
      vendorId: b.vendorId ? String(b.vendorId) : null,
      vendorName: v?.legalName ?? b.vendorName ?? '',
      billedTo: (b.billedTo ?? null) as Company | null,
      centre:
        centreRows.length > 1
          ? `${centreRows.length} centres`
          : (centres.get(String(centreRows[0]?.costCentreId)) ?? ''),
      dueDate: b.dueDate ?? null,
      overdue: Boolean(b.dueDate && startOfDay(b.dueDate) < today),
      category: b.categoryId ? (cats.get(String(b.categoryId)) ?? '') : '',
      categoryChangedBy: b.categoryChangedByName ?? '',
      base: a.base,
      gst: gstOf(a),
      total: a.total,
      tdsSet: Boolean(b.payment?.tdsSection),
      tdsSection: b.payment?.tdsSection ?? 'none',
      tdsRate: b.payment?.tdsRate ?? 0,
      tdsAmount: b.payment?.tdsAmount ?? 0,
      net: b.payment?.net ?? netPayable(a, b.payment?.tdsAmount ?? 0),
      utr: b.payment?.utr ?? '',
      runDate: b.payment?.runDate ?? null,
      notReady,
      zohoBooked: Boolean(b.zoho?.billId),
    };
  });

  const scheduleDates = upcomingRunDates(settings.schedule, today, 60).slice(0, 8);
  const billDates = rows.map((r) => r.runDate).filter((d): d is Date => Boolean(d));
  const runDates = [
    ...new Map(
      [...scheduleDates, ...billDates].map((d) => [startOfDay(d).getTime(), startOfDay(d)]),
    ).values(),
  ].sort((x, y) => x.getTime() - y.getTime());

  const requested = runDateInput ? startOfDay(new Date(runDateInput)) : null;
  const selected =
    requested && !Number.isNaN(requested.getTime())
      ? requested
      : (runDates.find((d) => d >= today) ?? runDates[0] ?? null);

  const inRun = selected
    ? rows.filter((r) => r.runDate && isSameDay(r.runDate, selected) && !r.notReady)
    : [];
  const notInRun = rows.filter((r) => !inRun.includes(r));
  const sum = (key: 'base' | 'gst' | 'tdsAmount' | 'net') => inRun.reduce((t, r) => t + r[key], 0);
  return {
    runDates: runDates.map((d) => ({
      date: d,
      count: rows.filter((r) => r.runDate && isSameDay(r.runDate, d) && !r.notReady).length,
    })),
    selected,
    inRun,
    notInRun,
    summary: {
      bills: inRun.length,
      base: sum('base'),
      gst: sum('gst'),
      tds: sum('tdsAmount'),
      net: sum('net'),
    },
  };
}

export const paymentEdit = z.object({
  billedTo: z.enum(COMPANIES).optional(),
  categoryId: z.string().refine(isValidId).optional(),
  tdsSection: z.enum(TDS_SECTIONS).optional(),
  tdsRate: z.number().min(0).max(100).optional(),
  runDate: z.coerce.date().nullable().optional(),
  utr: z.string().trim().max(40).optional(),
});

/** Finance adjusts a bill before paying it: category, TDS, run date or UTR. */
export async function updatePayment(actor: Actor, billId: string, input: z.input<typeof paymentEdit>) {
  assertFinance(actor);
  const e = paymentEdit.parse(input);
  if (!isValidId(billId)) throw notFound('Bill not found.');
  const bill = await Bill.findById(billId);
  if (!bill) throw notFound('Bill not found.');
  if (!['awaiting_finance', 'scheduled'].includes(bill.status as string))
    throw conflict('Only approved, unpaid bills can be changed here.');

  const changes: string[] = [];
  if (e.billedTo && e.billedTo !== bill.billedTo) {
    bill.billedTo = e.billedTo;
    changes.push(`billed to (${COMPANY_LABELS[e.billedTo]})`);
  }
  if (e.categoryId && e.categoryId !== String(bill.categoryId)) {
    if (!(await CostCategory.exists({ _id: e.categoryId, status: 'active' })))
      throw badRequest('Pick an active cost category.');
    bill.history.push({
      at: new Date(),
      byId: toId(actor.id),
      byName: actor.name,
      action: 'category_changed',
      from: String(bill.categoryId ?? ''),
      to: e.categoryId,
    });
    bill.categoryId = toId(e.categoryId);
    bill.categoryChangedById = toId(actor.id);
    bill.categoryChangedByName = actor.name;
    changes.push('category');
  }
  const payment = { ...(bill.payment ?? {}) } as NonNullable<typeof bill.payment>;
  if (e.tdsSection !== undefined) payment.tdsSection = e.tdsSection;
  if (e.tdsRate !== undefined) payment.tdsRate = e.tdsSection === 'none' ? 0 : e.tdsRate;
  if (e.tdsSection === 'none') payment.tdsRate = 0;
  if (e.tdsSection !== undefined || e.tdsRate !== undefined) {
    const a = amountsOf(bill.amounts);
    payment.tdsAmount = tdsAmount(a.base, payment.tdsRate ?? 0);
    payment.net = netPayable(a, payment.tdsAmount);
    payment.tdsBy = 'finance';
    changes.push('TDS');
  }
  if (e.runDate !== undefined) {
    payment.runDate = e.runDate ? startOfDay(e.runDate) : undefined;
    changes.push('run date');
  }
  if (e.utr !== undefined) payment.utr = e.utr;
  bill.payment = payment;
  await bill.save();
  if (changes.length)
    await audit(
      actor,
      'payment',
      String(bill._id),
      'updated',
      `Changed ${changes.join(', ')} on ${bill.number}`,
    );
  return bill.toObject();
}

/** Which centres a bill is charged to, and their shares when split (a single centre's share follows the total). */
const splitKey = (rows: { costCentreId: unknown; amount?: number | null }[]) =>
  JSON.stringify(
    rows.length === 1 ? [String(rows[0].costCentreId)] : rows.map((r) => [String(r.costCentreId), r.amount]),
  );

const paise = z.number().int().min(0);
export const financeBillEdit = z.object({
  invoiceNo: z.string().trim().min(1, 'Enter the invoice number.').max(60),
  invoiceDate: z.coerce.date(),
  amounts: z.object({
    base: paise,
    cgst: paise,
    sgst: paise,
    igst: paise,
    total: paise.min(1, 'Enter the bill total.'),
  }),
  categoryId: z.string().refine(isValidId, 'Pick a cost category.'),
  billedTo: z.enum(COMPANIES),
  split: z.object({
    method: z.enum(['single', 'equal', 'pct', 'amount']),
    rows: z
      .array(
        z.object({
          costCentreId: z.string().refine(isValidId),
          pct: z.number().min(0).max(100).optional(),
          amount: z.number().int().min(0).optional(),
        }),
      )
      .min(1)
      .max(30),
  }),
  reason: z.string().trim().min(3, 'Say what you changed and why.').max(500),
});

/**
 * Finance corrects an approved bill before it's paid: amounts, invoice, category, Billed To and
 * cost centres. Works while the bill waits for vendor verification too. TDS and net follow.
 */
export async function financeEditBill(actor: Actor, billId: string, input: z.input<typeof financeBillEdit>) {
  assertFinance(actor);
  const e = financeBillEdit.parse(input);
  if (!isValidId(billId)) throw notFound('Bill not found.');
  const bill = await Bill.findById(billId);
  if (!bill) throw notFound('Bill not found.');
  if (bill.status !== 'awaiting_finance')
    throw conflict('Only approved bills not yet in a bank file can be changed.');
  const check = checkTotal(e.amounts);
  if (!check.matches)
    throw badRequest(
      `Base and GST add up to ${formatINR(check.parts)}, not the total ${formatINR(e.amounts.total)}.`,
    );
  if (!(await CostCategory.exists({ _id: e.categoryId, status: 'active' })))
    throw badRequest('Pick an active cost category.');
  const centreIds = [...new Set(e.split.rows.map((r) => r.costCentreId))];
  if (centreIds.length !== e.split.rows.length) throw badRequest('Each cost centre can only appear once.');
  if ((await CostCentre.countDocuments({ _id: { $in: centreIds }, status: 'active' })) !== centreIds.length)
    throw badRequest('Pick active cost centres.');
  if (e.split.method !== 'single' && !allocateSplit(e.amounts.total, e.split.method, e.split.rows).ok)
    throw badRequest('The cost centre split doesn’t add up to the bill total.');

  const before = {
    amounts: amountsOf(bill.amounts),
    invoiceNo: bill.invoiceNo,
    invoiceDate: bill.invoiceDate?.toISOString().slice(0, 10),
    categoryId: String(bill.categoryId ?? ''),
    billedTo: bill.billedTo,
    split: splitKey(bill.split?.rows ?? []),
  };
  const split = buildSplit(e.amounts.total, e.split);
  bill.set({
    invoiceNo: e.invoiceNo,
    invoiceDate: startOfDay(e.invoiceDate),
    amounts: e.amounts,
    billedTo: e.billedTo,
    split,
  });
  const changes: string[] = [];
  if (JSON.stringify(before.amounts) !== JSON.stringify(e.amounts)) changes.push('amounts');
  if (before.invoiceNo !== e.invoiceNo || before.invoiceDate !== toISODate(startOfDay(e.invoiceDate)))
    changes.push('invoice');
  if (before.billedTo !== e.billedTo) changes.push('billed to');
  if (before.split !== splitKey(split.rows)) changes.push('cost centres');
  if (before.categoryId !== e.categoryId) {
    bill.categoryId = toId(e.categoryId);
    bill.categoryChangedById = toId(actor.id);
    bill.categoryChangedByName = actor.name;
    changes.push('category');
  }
  if (!changes.length) return bill.toObject();

  // TDS follows the new base: Finance's own rate is kept, otherwise the vendor's applies again.
  const payment = { ...(bill.payment ?? {}) } as NonNullable<typeof bill.payment>;
  if (payment.tdsBy === 'finance') {
    payment.tdsAmount = tdsAmount(e.amounts.base, payment.tdsRate ?? 0);
    payment.net = netPayable(amountsOf(e.amounts), payment.tdsAmount);
  } else {
    const vendor = bill.vendorId
      ? await Vendor.findById(bill.vendorId).select('status tdsRates ldc').lean()
      : null;
    Object.assign(payment, tdsPayment(vendor, bill));
  }
  bill.payment = payment;
  bill.history.push({
    at: new Date(),
    byId: toId(actor.id),
    byName: actor.name,
    action: 'finance_edited',
    comment: `Changed ${changes.join(', ')}: ${e.reason}`,
  });
  await bill.save();
  await audit(
    actor,
    'bill',
    String(bill._id),
    'finance_edited',
    `Finance changed ${changes.join(', ')} on ${bill.number}: ${e.reason}`,
  );
  return bill.toObject();
}

/**
 * Builds the Axis Bank upload file (.xlsx, no header row) for the chosen bills and marks them scheduled.
 * Each bill is paid from the account of the company it is billed to.
 */
export async function bankUploadFile(actor: Actor, runDate: Date, billIds: string[]): Promise<Buffer> {
  assertFinance(actor);
  if (billIds.length === 0) throw badRequest('Pick at least one bill.');
  if (billIds.length > 99)
    throw badRequest('The bank file takes at most 99 payments. Split the run into two files.');
  const bills = await Bill.find({
    _id: { $in: billIds.filter(isValidId) },
    status: { $in: ['awaiting_finance', 'scheduled'] },
  }).sort({ number: 1 });
  if (bills.length !== billIds.length)
    throw conflict('Some bills are no longer ready to pay. Refresh and try again.');
  const vendors = new Map(
    (await Vendor.find({ _id: { $in: bills.map((b) => b.vendorId) } }).lean()).map((v) => [String(v._id), v]),
  );
  const centreIdsOf = (b: (typeof bills)[number]): unknown[] =>
    (b.split?.rows ?? []).map((r: { costCentreId: unknown }) => r.costCentreId);
  const centres = new Map(
    (
      await CostCentre.find({ _id: { $in: bills.flatMap(centreIdsOf) } })
        .select('name type')
        .lean()
    ).map((c) => [String(c._id), c]),
  );
  const cats = new Map(
    (
      await CostCategory.find({ _id: { $in: bills.map((b) => b.categoryId).filter(Boolean) } })
        .select('name')
        .lean()
    ).map((c) => [String(c._id), c.name]),
  );
  const c = config();
  const settings = {
    ifscPrefix: c.BANK_IFSC_PREFIX,
    accounts: { kido: c.BANK_KIDO_ACCOUNT.trim(), amelio: c.BANK_AMELIO_ACCOUNT.trim() },
  };

  const payments: BankPayment[] = bills.map((b) => {
    const v = vendors.get(String(b.vendorId));
    if (!v || v.status !== 'verified' || !v.bank?.account || !v.bank?.ifsc)
      throw conflict(`${b.number}: the vendor isn’t verified or has no bank details.`);
    const company = b.billedTo as Company | undefined;
    if (!company) throw conflict(`${b.number}: set who it’s billed to (Kid-O or Amelio) first.`);
    if (zohoOn(company) && !v.zoho?.[company]?.contactId)
      throw conflict(
        `${b.number}: the vendor isn’t in ${COMPANY_LABELS[company]}’s Zoho Books yet. Add it there, then refresh vendors from Zoho.`,
      );
    if (!b.payment?.tdsSection)
      throw conflict(`${b.number}: TDS isn’t set yet. Verify the vendor or set TDS on the bill.`);
    if (!settings.accounts[company])
      throw conflict(
        `The bank account for ${COMPANY_LABELS[company]} isn’t set up. Ask your admin to add it to the app settings.`,
      );
    const billCentres = centreIdsOf(b).flatMap((id) => centres.get(String(id)) ?? []);
    return {
      company,
      net: b.payment?.net ?? netPayable(amountsOf(b.amounts), b.payment?.tdsAmount ?? 0),
      holder: v.bank.holder || v.legalName,
      account: v.bank.account,
      ifsc: v.bank.ifsc,
      detail: paymentDetail({
        centre: centreLabel(billCentres),
        category: cats.get(String(b.categoryId)) ?? '',
        invoiceDate: b.invoiceDate,
        note: b.notes,
        invoiceNo: b.invoiceNo,
      }),
    };
  });

  const now = new Date();
  for (const b of bills) {
    const from = b.status;
    b.status = 'scheduled';
    b.payment = { ...(b.payment ?? {}), runDate: startOfDay(runDate), scheduledAt: now } as NonNullable<
      typeof b.payment
    >;
    if (from !== 'scheduled')
      b.history.push({
        at: now,
        byId: toId(actor.id),
        byName: actor.name,
        action: 'scheduled',
        from,
        to: 'scheduled',
      });
    await b.save();
  }
  await audit(
    actor,
    'payment',
    null,
    'bank_file',
    `Downloaded the bank file for ${bills.length} bills (run ${toISODate(runDate)})`,
  );
  return writeXlsx(bankFileRows(startOfDay(runDate), payments, settings), 'Payments');
}

export const markPaidInput = z.object({
  paidOn: z.coerce.date(),
  bills: z
    .array(
      z.object({
        billId: z.string().refine(isValidId),
        utr: z.string().trim().min(4, 'Enter the UTR.').max(40),
      }),
    )
    .min(1),
});

export async function markPaid(actor: Actor, input: z.input<typeof markPaidInput>) {
  assertFinance(actor);
  const { paidOn, bills: items } = markPaidInput.parse(input);
  const bills = await Bill.find({ _id: { $in: items.map((i) => i.billId) }, status: 'scheduled' });
  if (bills.length !== items.length)
    throw conflict('Only bills in the bank file (scheduled) can be marked paid.');
  await recordPaid(
    actor,
    bills.map((bill) => ({
      bill,
      utr: items.find((i) => i.billId === String(bill._id))!.utr,
      paidOn,
      from: 'finance' as const,
    })),
  );
  return { paid: bills.length };
}

type BillDocument = InstanceType<typeof Bill>;

/**
 * Marks bills paid with their UTRs, tells the requesters and teaches the category suggestion.
 * Used when Finance types the UTRs and when they're read from Zoho Books (actor null).
 */
export async function recordPaid(
  actor: Pick<Actor, 'id' | 'name'> | null,
  paid: { bill: BillDocument; utr: string; paidOn: Date; from: 'zoho' | 'finance' }[],
) {
  if (!paid.length) return;
  const vendors = new Map(
    (
      await Vendor.find({ _id: { $in: paid.map((p) => p.bill.vendorId) } })
        .select('bank')
        .lean()
    ).map((v) => [String(v._id), v]),
  );
  const byName = actor?.name ?? 'Zoho Books';
  for (const { bill: b, utr, paidOn, from } of paid) {
    b.status = 'paid';
    b.payment = {
      ...(b.payment ?? {}),
      utr,
      utrFrom: from,
      paidAt: startOfDay(paidOn),
      paidToAccount: vendors.get(String(b.vendorId))?.bank?.account?.slice(-4) ?? '',
    } as NonNullable<typeof b.payment>;
    b.history.push({
      at: new Date(),
      byId: actor ? toId(actor.id) : undefined,
      byName,
      action: 'paid',
      from: 'scheduled',
      to: 'paid',
      comment: `UTR ${utr}${from === 'zoho' ? ' (from Zoho Books)' : ''}`,
    });
    await b.save();
    await notifyBill('paid', b.toObject(), { actorName: byName });
  }
  // The final category of each paid bill teaches the category suggestion.
  await learnFromPaidBills(paid.map((p) => p.bill.toObject()));
  await audit(
    actor,
    'payment',
    null,
    'paid',
    `Marked ${paid.length} bills as paid${paid[0].from === 'zoho' ? ' from Zoho Books' : ''}`,
  );
}

/** Names of requesters for filters. */
export async function requesterNames() {
  return User.find({ roles: 'requester' }).select('name').sort({ name: 1 }).lean();
}
