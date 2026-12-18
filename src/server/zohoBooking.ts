import { findState } from '@/domain/gstStates';
import {
  notInZohoMessage,
  paymentFromZohoBill,
  zohoBillBody,
  type BillForZoho,
  type ZohoSetup,
} from '@/domain/zohoBills';
import { COMPANY_LABELS, type Company, type TdsSection } from '@/domain/types';
import { isSameDay, startOfDay } from '@/lib/dates';
import { forbidden } from '@/lib/errors';
import { isValidId, toId } from '@/models/common';
import { Bill } from '@/models/Bill';
import { CostCategory, CostCentre } from '@/models/Masters';
import { FileObject } from '@/models/Support';
import { Vendor } from '@/models/Vendor';
import { audit } from './audit';
import type { Actor } from './context';
import { recordPaid } from './payments';
import { storage } from './storage';
import { amountsOf } from './tds';
import { zohoGet, zohoOn, zohoRequest } from './zoho';

/* ------------------------------------------------------------------ */
/* What each organisation has set up                                   */
/* ------------------------------------------------------------------ */

type Paged<K extends string, T> = Record<K, T[] | undefined> & { page_context?: { has_more_page?: boolean } };

async function allPages<K extends string, T>(
  company: Company,
  path: string,
  key: K,
  query: Record<string, string> = {},
): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await zohoGet<Paged<K, T>>(company, path, { ...query, page: String(page), per_page: '200' });
    out.push(...(r[key] ?? []));
    if (!r.page_context?.has_more_page) break;
  }
  return out;
}

/** Reads the accounts, taxes, branches and reporting tags a company's Zoho Books has. */
export async function readZohoSetup(company: Company): Promise<ZohoSetup> {
  type Account = { account_id: string; account_name: string; is_active?: boolean };
  type Tax = {
    tax_id: string;
    tax_name: string;
    tax_percentage: number;
    tax_type?: string;
    tax_specific_type?: string;
    status?: string;
    is_inactive?: boolean;
  };
  type Location = {
    location_id: string;
    location_name: string;
    is_location_active?: boolean;
    address?: { state_code?: string };
  };
  type Tag = { tag_id: string; tag_name: string; is_active?: boolean };

  const accounts = await allPages<'chartofaccounts', Account>(
    company,
    '/chartofaccounts',
    'chartofaccounts',
    { filter_by: 'AccountType.Active' },
  );
  const taxes = (await zohoGet<{ taxes?: Tax[] }>(company, '/settings/taxes')).taxes ?? [];
  const tdsTaxes =
    (await zohoGet<{ taxes?: Tax[] }>(company, '/settings/taxes', { is_tds_request: 'true' })).taxes ?? [];
  const locations = (await zohoGet<{ locations?: Location[] }>(company, '/locations')).locations ?? [];
  const tags = (await zohoGet<{ tags?: Tag[] }>(company, '/reportingtags')).tags ?? [];
  const tagOptions: ZohoSetup['tagOptions'] = [];
  for (const t of tags.filter((x) => x.is_active !== false)) {
    const r = await zohoGet<{ options?: { option_id: string; option_name: string; is_active?: boolean }[] }>(
      company,
      '/reportingtags/options',
      { tag_id: t.tag_id },
    );
    for (const o of r.options ?? [])
      if (o.is_active !== false)
        tagOptions.push({ tagId: t.tag_id, optionId: o.option_id, name: o.option_name });
  }
  const active = (t: Tax) => !t.is_inactive && (t.status ?? 'Active').toLowerCase() === 'active';
  return {
    accounts: accounts
      .filter((a) => a.is_active !== false)
      .map((a) => ({ id: a.account_id, name: a.account_name })),
    // In-state GST is a tax group (CGST + SGST); out of state it's an IGST tax.
    taxes: taxes
      .filter(active)
      .filter((t) => t.tax_type === 'tax_group' || t.tax_specific_type === 'igst')
      .map((t) => ({
        id: t.tax_id,
        name: t.tax_name,
        percentage: Number(t.tax_percentage),
        igst: t.tax_specific_type === 'igst',
      })),
    tdsTaxes: tdsTaxes.filter(active).map((t) => ({
      id: t.tax_id,
      name: t.tax_name,
      percentage: Number(t.tax_percentage),
      specificType: t.tax_specific_type ?? '',
    })),
    locations: locations
      .filter((l) => l.is_location_active !== false && l.address?.state_code)
      .map((l) => ({
        id: l.location_id,
        name: l.location_name,
        stateCode: String(l.address!.state_code).toUpperCase(),
      })),
    tagOptions,
  };
}

/* ------------------------------------------------------------------ */
/* Book in Zoho                                                        */
/* ------------------------------------------------------------------ */

export interface BookingResult {
  booked: { billId: string; number: string; zohoBillId: string; differs: boolean; attached: boolean }[];
  held: { billId: string; number: string; message: string; missing: string[] }[];
}

function assertFinance(actor: Actor) {
  if (!actor.roles.includes('finance')) throw forbidden();
}

/**
 * Books bills from the bank file in the Zoho Books of the company each is billed to, with the
 * bill attached. A bill that's already booked is skipped; one Zoho can't take is held with the
 * shared "not set up in Zoho" message and what's missing.
 */
export async function bookBillsInZoho(actor: Actor, billIds: string[]): Promise<BookingResult> {
  assertFinance(actor);
  const ids = billIds.filter(isValidId);
  const bills = await Bill.find({
    _id: { $in: ids },
    status: { $in: ['scheduled', 'paid'] },
    'zoho.billId': { $in: [null, ''] },
  }).sort({ number: 1 });
  const result: BookingResult = { booked: [], held: [] };
  if (!bills.length) return result;

  const vendors = new Map(
    (await Vendor.find({ _id: { $in: bills.map((b) => b.vendorId) } }).lean()).map((v) => [String(v._id), v]),
  );
  const centreIds = bills.flatMap((b) =>
    (b.split?.rows ?? []).map((r: { costCentreId: unknown }) => r.costCentreId),
  );
  const centres = new Map(
    (await CostCentre.find({ _id: { $in: centreIds } }).lean()).map((c) => [String(c._id), c]),
  );
  const cats = new Map(
    (await CostCategory.find({ _id: { $in: bills.map((b) => b.categoryId).filter(Boolean) } }).lean()).map(
      (c) => [String(c._id), c],
    ),
  );
  const setups = new Map<Company, ZohoSetup>();

  for (const b of bills) {
    const company = b.billedTo as Company | undefined;
    const hold = (message: string, missing: string[] = []) =>
      result.held.push({ billId: String(b._id), number: b.number, message, missing });
    if (!company) {
      hold('Set who the bill is billed to (Kid-O or Amelio) first.');
      continue;
    }
    if (!zohoOn(company)) {
      hold(`Zoho Books isn’t connected for ${COMPANY_LABELS[company]}.`);
      continue;
    }
    if (!setups.has(company)) setups.set(company, await readZohoSetup(company));
    const v = vendors.get(String(b.vendorId));
    const cat = cats.get(String(b.categoryId));
    const a = amountsOf(b.amounts);
    const input: BillForZoho = {
      number: b.number,
      invoiceNo: b.invoiceNo ?? '',
      invoiceDate: b.invoiceDate ?? null,
      dueDate: b.billDueDate ?? b.dueDate ?? null,
      billedTo: company,
      billedToGstin: b.billedToGstin ?? '',
      // The vendor's address is the source of supply.
      vendorState: b.vendorState || findState(v?.state)?.code || '',
      notes: b.notes ?? '',
      amounts: { base: a.base, cgst: a.cgst, sgst: a.sgst, igst: a.igst, total: a.total },
      tdsSection: (b.payment?.tdsSection as TdsSection | undefined) ?? null,
      tdsRate: b.payment?.tdsRate ?? 0,
      vendor: {
        contactId: v?.zoho?.[company]?.contactId ?? null,
        gstin: b.gstin || v?.gstin || '',
        gstRegistered: v?.gstRegistered ?? Boolean(b.gstin || v?.gstin),
      },
      category: {
        name: cat?.name ?? '',
        zohoAccount: cat?.zohoAccount ?? '',
        otherZohoNames: cat?.otherZohoNames ?? [],
      },
      rows: (b.split?.rows ?? []).map((r: { costCentreId: unknown; amount?: number | null }) => {
        const c = centres.get(String(r.costCentreId));
        return {
          name: c?.name ?? '',
          zohoName: c?.zohoName ?? '',
          company: (c?.company as Company | undefined) ?? null,
          amount: r.amount ?? a.total,
        };
      }),
    };
    const built = zohoBillBody(input, setups.get(company)!);
    if (!built.ok) {
      hold(notInZohoMessage(COMPANY_LABELS[company]), built.missing);
      continue;
    }
    let created: { bill_id?: string; total?: number } | undefined;
    try {
      created = (
        await zohoRequest<{ bill?: { bill_id?: string; total?: number } }>(company, 'POST', '/bills', {
          body: built.body,
        })
      ).bill;
    } catch (e) {
      hold((e as Error).message);
      continue;
    }
    if (!created?.bill_id) {
      hold('Zoho Books didn’t return the new bill. Check Zoho before booking it again.');
      continue;
    }
    const zohoTotal = Math.round((created.total ?? 0) * 100);
    b.zoho = {
      company,
      billId: String(created.bill_id),
      bookedAt: new Date(),
      total: zohoTotal,
    } as NonNullable<typeof b.zoho>;
    b.history.push({
      at: new Date(),
      byId: toId(actor.id),
      byName: actor.name,
      action: 'booked_in_zoho',
      comment: `Booked in ${COMPANY_LABELS[company]}’s Zoho Books`,
    });
    await b.save();
    const attached = await attachBillFile(
      company,
      String(created.bill_id),
      b.billFileId ? String(b.billFileId) : null,
    );
    // Zoho's total is after TDS, so it should match our net payable to the rupee.
    const differs = Math.abs(zohoTotal - (b.payment?.net ?? a.total)) > 100;
    result.booked.push({
      billId: String(b._id),
      number: b.number,
      zohoBillId: String(created.bill_id),
      differs,
      attached,
    });
  }
  if (result.booked.length) {
    await audit(
      actor,
      'payment',
      null,
      'booked_in_zoho',
      `Booked ${result.booked.length} bills in Zoho Books${result.held.length ? ` (${result.held.length} held)` : ''}`,
    );
  }
  return result;
}

/** Attaches the bill's file to the Zoho bill. A failure here doesn't undo the booking. */
async function attachBillFile(company: Company, zohoBillId: string, fileId: string | null): Promise<boolean> {
  if (!fileId) return false;
  try {
    const file = await FileObject.findById(fileId).lean();
    if (!file) return false;
    const data = await storage().get(file.key);
    const form = new FormData();
    form.append('attachment', new Blob([new Uint8Array(data)], { type: file.contentType }), file.name);
    await zohoRequest(company, 'POST', `/bills/${encodeURIComponent(zohoBillId)}/attachment`, { body: form });
    return true;
  } catch {
    return false;
  }
}

/** The bills in a run that are in the bank file or paid, for the Book in Zoho button. */
export async function runBillIds(runDate: Date): Promise<string[]> {
  const bills = await Bill.find({
    status: { $in: ['scheduled', 'paid'] },
    'payment.runDate': startOfDay(runDate),
  })
    .select('payment')
    .lean();
  return bills
    .filter((b) => b.payment?.runDate && isSameDay(b.payment.runDate, runDate))
    .map((b) => String(b._id));
}

/* ------------------------------------------------------------------ */
/* Refresh UTR                                                         */
/* ------------------------------------------------------------------ */

export interface UtrRefreshResult {
  checked: number;
  paid: { number: string; utr: string }[];
  /** Paid in Zoho, but the payment has no reference number to use as the UTR. */
  noUtr: string[];
  partly: string[];
  failed: string[];
}

/**
 * Reads the payments recorded in Zoho Books against booked bills in the bank file, and marks a
 * bill paid once Zoho shows it fully paid, with the payment's reference number as the UTR.
 * Finance runs it from the payment run; the daily job runs it with no actor.
 */
export async function refreshUtrsFromZoho(actor: Actor | null): Promise<UtrRefreshResult> {
  if (actor) assertFinance(actor);
  const bills = await Bill.find({ status: 'scheduled', 'zoho.billId': { $nin: [null, ''] } }).sort({
    number: 1,
  });
  const result: UtrRefreshResult = { checked: bills.length, paid: [], noUtr: [], partly: [], failed: [] };
  const toPay: Parameters<typeof recordPaid>[1] = [];
  for (const b of bills) {
    const company = b.zoho!.company as Company;
    try {
      const r = await zohoGet<{ bill?: Parameters<typeof paymentFromZohoBill>[0] }>(
        company,
        `/bills/${encodeURIComponent(b.zoho!.billId!)}`,
      );
      const p = paymentFromZohoBill(r.bill ?? {});
      if (!p.paid) {
        if (p.partly) result.partly.push(b.number);
      } else if (!p.utr) {
        result.noUtr.push(b.number);
      } else {
        toPay.push({ bill: b, utr: p.utr, paidOn: p.paidOn ?? new Date(), from: 'zoho' });
        result.paid.push({ number: b.number, utr: p.utr });
      }
    } catch {
      result.failed.push(b.number);
    }
  }
  await recordPaid(actor, toPay);
  return result;
}
