/** Names compare without case, spacing or punctuation ("Retail & Tech Park" = "retail and tech park"). */
const key = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '');
import { stateOfGstin } from './gstStates';
import type { Company, TdsSection } from './types';

/* ------------------------------------------------------------------ */
/* What one Zoho Books organisation has set up, read once per booking  */
/* ------------------------------------------------------------------ */

export interface ZohoSetup {
  accounts: { id: string; name: string }[];
  /** GST rates: tax groups (GST18) for in-state bills and IGST taxes for out-of-state ones. */
  taxes: { id: string; name: string; percentage: number; igst: boolean }[];
  tdsTaxes: { id: string; name: string; percentage: number; specificType: string }[];
  /** Branches, by the two-letter state code of their address. */
  locations: { id: string; name: string; stateCode: string }[];
  /** Reporting tag options: each cost centre is one option of one tag. */
  tagOptions: { tagId: string; optionId: string; name: string }[];
}

/* ------------------------------------------------------------------ */
/* An app bill, with what it refers to already looked up               */
/* ------------------------------------------------------------------ */

export interface BillForZoho {
  number: string;
  invoiceNo: string;
  invoiceDate: Date | null;
  dueDate: Date | null;
  billedTo: Company;
  billedToGstin: string;
  /** Two-letter state of the vendor's address on the bill. */
  vendorState: string;
  notes?: string;
  amounts: { base: number; cgst: number; sgst: number; igst: number; total: number };
  tdsSection: TdsSection | null;
  tdsRate: number;
  vendor: { contactId: string | null; gstin: string; gstRegistered: boolean };
  category: { name: string; zohoAccount: string; otherZohoNames: string[] };
  /** Cost centre rows, amounts in paise (of the bill total). */
  rows: { name: string; zohoName: string; company: Company | null; amount: number }[];
}

export type ZohoBillResult =
  { ok: true; body: Record<string, unknown>; lines: number } | { ok: false; missing: string[] };

/** The one message for anything a bill needs that the organisation's Zoho Books doesn't have. */
export const notInZohoMessage = (companyName: string) =>
  `This bill can’t be booked in ${companyName}’s Zoho Books yet: something it uses isn’t set up there. Set it up in Zoho Books, then book it again.`;

const GST_RATES = [0, 5, 12, 18, 28, 40];
const same = (a: string, b: string) => key(a) === key(b);
const rupees = (paise: number) => Math.round(paise) / 100;
const isoDate = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** The standard GST rate nearest to what the bill charges. */
export function gstRateOf(base: number, gst: number): number {
  if (base <= 0 || gst <= 0) return 0;
  const pct = (gst / base) * 100;
  return GST_RATES.reduce((best, r) => (Math.abs(r - pct) < Math.abs(best - pct) ? r : best), 0);
}

/** Zoho's kinds of TDS tax for each section (by "tax_specific_type"). */
const TDS_TYPES: Record<Exclude<TdsSection, 'none'>, string[]> = {
  '194C': [
    'contract_payments_individual_or_huf',
    'contract_payments_other_individual_or_huf',
    'payment_contractors_and_professionals',
  ],
  '194J': ['professional_fees', 'technical_services'],
  '194I': ['rent_land_furniture'],
  '194H': ['commission_or_brokerage'],
  '194Q': ['purchase_of_goods'],
};

/** The Zoho TDS tax for a section and rate; ordinary taxes before lower-deduction (LDC) ones. */
export function tdsTaxFor(setup: ZohoSetup, section: TdsSection | null, rate: number) {
  if (!section || section === 'none' || !rate) return null;
  const types = TDS_TYPES[section];
  const matches = setup.tdsTaxes.filter(
    (t) => types.includes(t.specificType) && Math.abs(t.percentage - rate) < 0.001,
  );
  return matches.sort((a, b) => Number(/393|ldc/i.test(a.name)) - Number(/393|ldc/i.test(b.name)))[0] ?? null;
}

/** Splits the base amount across the rows in proportion to their share of the total; the last row takes the rounding. */
export function baseShares(base: number, rows: { amount: number }[]): number[] {
  const total = rows.reduce((t, r) => t + r.amount, 0);
  if (rows.length === 1 || total <= 0) return rows.map((_, i) => (i === 0 ? base : 0));
  const shares = rows.map((r) => Math.round((base * r.amount) / total));
  shares[shares.length - 1] = base - shares.slice(0, -1).reduce((t, s) => t + s, 0);
  return shares;
}

/**
 * The Zoho Books bill for an app bill: branch and destination of supply from the Bill To GSTIN,
 * source of supply from the vendor's state, one line per cost centre with the category's account,
 * the centre's reporting tag (the other company's centres go to Corporate), GST and TDS.
 * Lists everything Zoho doesn't have instead, so it can all be set up at once.
 */
export function zohoBillBody(b: BillForZoho, setup: ZohoSetup): ZohoBillResult {
  const missing: string[] = [];
  const destination = stateOfGstin(b.billedToGstin)?.code ?? '';
  const source = b.vendorState || stateOfGstin(b.vendor.gstin)?.code || '';
  if (!b.vendor.contactId) missing.push('The vendor');
  if (!destination) missing.push('The Bill To GSTIN on the bill');
  const location = destination ? setup.locations.find((l) => l.stateCode === destination) : undefined;
  if (destination && !location)
    missing.push(`A branch in ${stateOfGstin(b.billedToGstin)?.name ?? destination}`);
  if (!source) missing.push('The vendor’s state');

  const names = [b.category.zohoAccount, ...b.category.otherZohoNames, b.category.name].filter(Boolean);
  const account = names.map((n) => setup.accounts.find((a) => same(a.name, n))).find(Boolean);
  if (!account) missing.push(`The account “${b.category.zohoAccount || b.category.name}”`);

  const tagOf = (row: BillForZoho['rows'][number]) => {
    const name = row.company && row.company !== b.billedTo ? 'Corporate' : row.zohoName || row.name;
    const option = setup.tagOptions.find((o) => same(o.name, name));
    if (!option) missing.push(`The reporting tag option “${name}”`);
    return option;
  };
  const tags = b.rows.map(tagOf);

  const gst = b.amounts.cgst + b.amounts.sgst + b.amounts.igst;
  const charged = b.vendor.gstRegistered && Boolean(b.vendor.gstin);
  const rate = gstRateOf(b.amounts.base, gst);
  const igst =
    b.amounts.igst > 0 || (b.amounts.cgst === 0 && Boolean(source && destination && source !== destination));
  const tax = charged ? setup.taxes.find((t) => t.igst === igst && t.percentage === rate) : undefined;
  if (charged && !tax) missing.push(`The tax ${igst ? 'IGST' : 'GST'}${rate}`);

  const tds = tdsTaxFor(setup, b.tdsSection, b.tdsRate);
  if (b.tdsSection && b.tdsSection !== 'none' && b.tdsRate && !tds)
    missing.push(`A TDS tax for ${b.tdsSection} at ${b.tdsRate}%`);

  if (missing.length) return { ok: false, missing: [...new Set(missing)] };

  const shares = baseShares(b.amounts.base, b.rows);
  const line_items = b.rows.map((row, i) => ({
    account_id: account!.id,
    description: b.rows.length > 1 ? `${row.name} (${b.number})` : b.number,
    rate: rupees(shares[i]),
    quantity: 1,
    location_id: location!.id,
    tags: [{ tag_id: tags[i]!.tagId, tag_option_id: tags[i]!.optionId }],
    ...(tax ? { tax_id: tax.id } : {}),
    ...(tds ? { tds_tax_id: tds.id } : {}),
  }));
  const body: Record<string, unknown> = {
    vendor_id: b.vendor.contactId,
    bill_number: b.invoiceNo || b.number,
    reference_number: b.number,
    location_id: location!.id,
    source_of_supply: source,
    destination_of_supply: destination,
    gst_treatment: charged ? 'business_gst' : 'business_none',
    ...(charged ? { gst_no: b.vendor.gstin } : {}),
    is_inclusive_tax: false,
    line_items,
    notes: [`Kido Payments ${b.number}`, b.notes].filter(Boolean).join(' · ').slice(0, 1000),
  };
  if (b.invoiceDate) body.date = isoDate(b.invoiceDate);
  if (b.dueDate) body.due_date = isoDate(b.dueDate);
  return { ok: true, body, lines: line_items.length };
}

/** What Zoho says about a booked bill's payment: the UTRs (reference numbers) once it's fully paid. */
export function paymentFromZohoBill(bill: {
  status?: string;
  balance?: number;
  payments?: { reference_number?: string; date?: string; amount?: number }[];
}) {
  const payments = bill.payments ?? [];
  if (!payments.length || (bill.balance ?? 0) > 0.009)
    return { paid: false as const, partly: payments.length > 0 };
  const utrs = [...new Set(payments.map((p) => (p.reference_number ?? '').trim()).filter(Boolean))];
  const dates = payments
    .map((p) => p.date)
    .filter((d): d is string => Boolean(d))
    .sort();
  return {
    paid: true as const,
    utr: utrs.join(', ').slice(0, 40),
    paidOn: dates.length ? new Date(`${dates[dates.length - 1]}T00:00:00+05:30`) : null,
  };
}
