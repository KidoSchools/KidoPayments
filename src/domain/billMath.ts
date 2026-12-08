import type { Paise } from '@/lib/money';
import type { SplitMethod, TdsSection } from './types';

export interface Amounts {
  base: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  total: Paise;
}

/** Totals within half a rupee are treated as matching (rounding on printed bills). */
const MATCH_TOLERANCE: Paise = 50;

export interface TotalCheck {
  parts: Paise;
  total: Paise;
  matches: boolean;
  /** total − parts: positive when the parts add up to less than the bill total. */
  difference: Paise;
}

/** Checks Base + CGST + SGST + IGST against the bill total. */
export function checkTotal(a: Amounts): TotalCheck {
  const parts = a.base + a.cgst + a.sgst + a.igst;
  const difference = a.total - parts;
  return { parts, total: a.total, matches: Math.abs(difference) < MATCH_TOLERANCE, difference };
}

export function gstOf(a: Pick<Amounts, 'cgst' | 'sgst' | 'igst'>): Paise {
  return a.cgst + a.sgst + a.igst;
}

export interface SplitRowInput {
  costCentreId: string;
  /** Percentage as typed, used when method = 'pct'. */
  pct?: number;
  /** Amount in paise, used when method = 'amount'. */
  amount?: Paise;
}

export interface SplitRow {
  costCentreId: string;
  pct: number;
  amount: Paise;
}

export interface SplitResult {
  rows: SplitRow[];
  allocated: Paise;
  pctTotal: number;
  ok: boolean;
  /** total − allocated */
  left: Paise;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Allocates a bill total across cost centres.
 * - equal: splits evenly; the last row absorbs the rounding remainder.
 * - pct: each row gets total × pct / 100; must add up to 100%.
 * - amount: rows carry their own amounts; must add up to the total.
 */
export function allocateSplit(total: Paise, method: SplitMethod, inputs: SplitRowInput[]): SplitResult {
  const n = inputs.length;
  let rows: SplitRow[];
  if (n === 0) {
    rows = [];
  } else if (method === 'equal') {
    const each = Math.floor(total / n);
    rows = inputs.map((r, i) => {
      const amount = i === n - 1 ? total - each * (n - 1) : each;
      return { costCentreId: r.costCentreId, amount, pct: total ? round2((amount / total) * 100) : 0 };
    });
  } else if (method === 'pct') {
    rows = inputs.map((r) => {
      const pct = round2(r.pct ?? 0);
      return { costCentreId: r.costCentreId, pct, amount: Math.round((total * pct) / 100) };
    });
  } else {
    rows = inputs.map((r) => {
      const amount = Math.round(r.amount ?? 0);
      return { costCentreId: r.costCentreId, amount, pct: total ? round2((amount / total) * 100) : 0 };
    });
  }
  const allocated = rows.reduce((t, r) => t + r.amount, 0);
  const pctTotal = round2(rows.reduce((t, r) => t + r.pct, 0));
  const ok =
    n > 0 &&
    (method === 'pct' ? Math.abs(pctTotal - 100) < 0.01 : Math.abs(total - allocated) < MATCH_TOLERANCE) &&
    new Set(inputs.map((r) => r.costCentreId)).size === n;
  // With percentages that add to 100, push any rounding paise onto the last row.
  if (ok && method === 'pct' && allocated !== total && rows.length > 0) {
    rows[rows.length - 1] = { ...rows[rows.length - 1], amount: rows[rows.length - 1].amount + (total - allocated) };
  }
  const finalAllocated = rows.reduce((t, r) => t + r.amount, 0);
  return { rows, allocated: finalAllocated, pctTotal, ok, left: total - finalAllocated };
}

/** TDS is deducted on the base amount. Rate is a percentage, e.g. 2 for 2%. */
export function tdsAmount(base: Paise, ratePct: number): Paise {
  if (!Number.isFinite(ratePct) || ratePct <= 0) return 0;
  return Math.round((base * ratePct) / 100);
}

/** Net payable = Base + GST − TDS. */
export function netPayable(a: Amounts, tds: Paise): Paise {
  return a.base + gstOf(a) - tds;
}

/** Usual TDS rate for a section and type of business (Income-tax Act defaults). */
export function suggestedTdsRate(section: TdsSection, entity: 'company' | 'firm' | 'individual'): number {
  switch (section) {
    case '194C':
      return entity === 'individual' ? 1 : 2;
    case '194J':
    case '194I':
      return 10;
    case '194H':
      return 2;
    case '194Q':
      return 0.1;
    default:
      return 0;
  }
}

export interface VendorTdsRate {
  /** Cost category id, or null for "All other categories". */
  categoryId: string | null;
  section: TdsSection;
  rate: number;
}

/**
 * Picks the vendor's TDS rate for a bill: the row for the bill's cost category,
 * else the "All other categories" row. A valid lower-deduction certificate caps the rate.
 */
export function pickVendorTds(
  rates: VendorTdsRate[],
  categoryId: string | null,
  ldc?: { rate: number; validUntil: Date | null } | null,
  on: Date = new Date(),
): { section: TdsSection; rate: number } {
  const row = rates.find((r) => categoryId && r.categoryId === categoryId) ?? rates.find((r) => r.categoryId === null);
  const picked = row ? { section: row.section, rate: row.rate } : { section: 'none' as TdsSection, rate: 0 };
  if (ldc && picked.section !== 'none' && (!ldc.validUntil || ldc.validUntil >= on) && ldc.rate < picked.rate) {
    return { section: picked.section, rate: ldc.rate };
  }
  return picked;
}
