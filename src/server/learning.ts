import { z } from 'zod';
import { canManageMasters } from '@/domain/access';
import { suggestCategory, voteHistory, type CategorySuggestion, type HistoryVote, type PastExample } from '@/domain/categorySuggest';
import type { Confidence } from '@/domain/types';
import { vendorNameKey } from '@/domain/vendorName';
import { cell, readCsv } from '@/lib/csv';
import { parseDate } from '@/lib/dates';
import { badRequest, forbidden } from '@/lib/errors';
import { logError } from '@/lib/log';
import { toPaise } from '@/lib/money';
import { excelDate } from '@/lib/xlsx';
import { Bill } from '@/models/Bill';
import { CategoryExample } from '@/models/CategoryExample';
import { toId, type Id } from '@/models/common';
import { CostCategory, CostCentre } from '@/models/Masters';
import { audit } from './audit';
import type { Actor } from './context';
import { classifyCategory, type BillReading, type CategoryChoice } from './extraction';
import { GSTIN_RE } from './vendors';

const DAY = 86_400_000;
const daysBetween = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) / DAY;

function assertAdmin(actor: Actor) {
  if (!canManageMasters(actor)) throw forbidden();
}

/* ------------------------------------------------------------------ */
/* Finding a vendor's past bills                                       */
/* ------------------------------------------------------------------ */

export interface VendorRef {
  vendorId?: string | null;
  gstin?: string | null;
  name?: string | null;
}

/** Mongo filter for examples of the same vendor: same vendor record, GSTIN, or normalised name. */
function sameVendor(v: VendorRef): Record<string, unknown> | null {
  const or: Record<string, unknown>[] = [];
  if (v.vendorId) or.push({ vendorId: toId(v.vendorId) });
  if (v.gstin) or.push({ gstin: v.gstin.toUpperCase() });
  const key = vendorNameKey(v.name);
  if (key) or.push({ vendorKey: key });
  return or.length ? { $or: or } : null;
}

interface ExampleLite {
  _id: Id;
  source: string;
  categoryId: Id;
  date: Date;
}

const toPast = (docs: ExampleLite[], asOf: Date): PastExample[] =>
  docs.map((d) => ({ categoryId: String(d.categoryId), confirmed: d.source === 'bill', ageDays: daysBetween(asOf, d.date) }));

async function vendorExamples(v: VendorRef, exclude: Id[] = []): Promise<ExampleLite[]> {
  const filter = sameVendor(v);
  if (!filter) return [];
  return CategoryExample.find({ ...filter, ...(exclude.length ? { _id: { $nin: exclude } } : {}) })
    .sort({ date: -1 })
    .limit(60)
    .select('source categoryId date')
    .lean<ExampleLite[]>();
}

/** Past bills described like this one (Mongo text search over descriptions). */
async function similarExamples(text: string, exclude: Id[] = [], limit = 8) {
  const words = text.replace(/[^\p{L}\p{N} ]+/gu, ' ').trim();
  if (words.length < 3) return [];
  try {
    // Text search needs the text index; init() waits until Mongoose has built it.
    await CategoryExample.init();
    return await CategoryExample.find(
    { $text: { $search: words.slice(0, 300) }, description: { $ne: '' }, ...(exclude.length ? { _id: { $nin: exclude } } : {}) },
    { score: { $meta: 'textScore' } },
  )
    .sort({ score: { $meta: 'textScore' } })
      .limit(limit)
      .select('vendorName description categoryId')
      .lean();
  } catch (err) {
    logError('Finding similar past bills failed', err);
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Suggesting a category for a new bill                                */
/* ------------------------------------------------------------------ */

interface CategoryLite {
  _id: unknown;
  code: string;
  name: string;
  description?: string | null;
}

/**
 * Suggests a cost category for a bill that has just been read. Uses the vendor's past bills
 * first; when they don't settle it, asks the AI with the category descriptions, the vendor's
 * history and similar past bills.
 */
export async function suggestForBill(input: {
  vendor: { _id: unknown; gstin?: string | null; legalName?: string | null; usualCategoryId?: unknown } | null;
  reading: BillReading;
  categories: CategoryLite[];
  asOf?: Date;
  /** For the accuracy check: examples to leave out. */
  exclude?: Id[];
}): Promise<CategorySuggestion | null> {
  const { vendor, reading, categories } = input;
  const asOf = input.asOf ?? new Date();
  const validIds = new Set(categories.map((c) => String(c._id)));
  const ref: VendorRef = {
    vendorId: vendor ? String(vendor._id) : null,
    gstin: vendor?.gstin || reading.gstin.value,
    name: vendor?.legalName || reading.vendorName.value,
  };
  const past = await vendorExamples(ref, input.exclude);
  const history = voteHistory(toPast(past, asOf), validIds);
  const byName = reading.category.value ? categories.find((c) => c.name.toLowerCase() === reading.category.value!.toLowerCase()) : undefined;
  const fromBill = byName ? { categoryId: String(byName._id), confidence: reading.category.confidence } : null;
  const vendorUsualCategoryId = vendor?.usualCategoryId ? String(vendor.usualCategoryId) : null;

  let fromModel: { categoryId: string; confidence: Confidence } | null = null;
  if (history?.confidence !== 'high') {
    fromModel = await askModel({ ref, reading, categories, past, exclude: input.exclude });
  }
  return suggestCategory({ history, fromModel, vendorUsualCategoryId, fromBill, validIds });
}

async function askModel(input: { ref: VendorRef; reading: BillReading; categories: CategoryLite[]; past: ExampleLite[]; exclude?: Id[] }) {
  const codeOf = new Map(input.categories.map((c) => [String(c._id), c.code]));
  const counts = new Map<string, number>();
  for (const p of input.past.slice(0, 30)) {
    const code = codeOf.get(String(p.categoryId));
    if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const items = input.reading.items.value ?? '';
  const similar = await similarExamples(`${items} ${input.ref.name ?? ''}`, input.exclude);
  const choices: CategoryChoice[] = input.categories.map((c) => ({ code: c.code, name: c.name, description: c.description ?? '' }));
  const pick = await classifyCategory({
    bill: { vendorName: input.ref.name ?? '', items, amount: input.reading.total.value },
    categories: choices,
    vendorHistory: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([code, count]) => ({ code, count })),
    examples: similar.flatMap((s) => {
      const code = codeOf.get(String(s.categoryId));
      return code ? [{ vendorName: s.vendorName, description: s.description, code }] : [];
    }),
  });
  if (!pick) return null;
  const cat = input.categories.find((c) => c.code === pick.code);
  return cat ? { categoryId: String(cat._id), confidence: pick.confidence } : null;
}

/* ------------------------------------------------------------------ */
/* Learning from paid bills                                            */
/* ------------------------------------------------------------------ */

interface PaidBill {
  _id: unknown;
  vendorId?: unknown;
  vendorName?: string | null;
  gstin?: string | null;
  categoryId?: unknown;
  categorySuggestion?: { categoryId?: unknown; source?: string | null } | null;
  read?: unknown;
  notes?: string | null;
  invoiceDate?: Date | null;
  amounts?: { total?: number | null } | null;
  split?: { rows?: { costCentreId?: unknown }[] } | null;
  payment?: { paidAt?: Date | null } | null;
}

/**
 * Saves a paid bill's final category as a confirmed example, so the next similar bill
 * gets it. Any correction made on the way (by the requester, an approver or Finance) is in
 * the final category. Safe to call again for the same bill.
 */
export async function learnFromPaidBill(bill: PaidBill): Promise<void> {
  if (!bill.categoryId) return;
  const read = (bill.read ?? {}) as Partial<BillReading>;
  const doc = {
    source: 'bill' as const,
    billId: bill._id,
    vendorId: bill.vendorId ?? undefined,
    vendorName: bill.vendorName ?? '',
    vendorKey: vendorNameKey(bill.vendorName),
    gstin: bill.gstin ?? '',
    description: (read.items?.value || bill.notes || '').slice(0, 300),
    amount: bill.amounts?.total ?? null,
    date: bill.invoiceDate ?? bill.payment?.paidAt ?? new Date(),
    categoryId: bill.categoryId,
    costCentreId: bill.split?.rows?.[0]?.costCentreId ?? undefined,
    suggestedCategoryId: bill.categorySuggestion?.categoryId ?? undefined,
    suggestedSource: bill.categorySuggestion?.source ?? undefined,
  };
  await CategoryExample.updateOne({ billId: bill._id }, { $set: doc }, { upsert: true });
}

/** learnFromPaidBill for a batch, logging (never throwing) so a payment is never held up. */
export async function learnFromPaidBills(bills: PaidBill[]): Promise<void> {
  for (const b of bills) {
    try {
      await learnFromPaidBill(b);
    } catch (err) {
      logError('Learning from a paid bill failed', err);
    }
  }
}

/** Learns from bills that were paid before learning was switched on. Returns how many were added. */
export async function learnFromEarlierPaidBills(actor: Actor): Promise<number> {
  assertAdmin(actor);
  const known = await CategoryExample.distinct('billId', { source: 'bill' });
  const bills = await Bill.find({ status: 'paid', categoryId: { $exists: true }, _id: { $nin: known } }).lean();
  await learnFromPaidBills(bills as PaidBill[]);
  if (bills.length) await audit(actor, 'learning', null, 'learned', `Learned from ${bills.length} bills paid earlier`);
  return bills.length;
}

/* ------------------------------------------------------------------ */
/* Importing past bills                                                */
/* ------------------------------------------------------------------ */

const MAX_PAST_BILLS = 50_000;

export interface PastBillsResult {
  /** Data rows in the file. */
  total: number;
  /** Rows that are fine. */
  ready: number;
  /** Bills (examples) the good rows make: a Zoho export's lines are merged per bill and category. */
  bills: number;
  /** Rows that will be (or were) left out, with why. First 200 only. */
  errors: { row: number; message: string }[];
  errorCount: number;
  /** Category values that matched no category, with how many rows use each. */
  unmatchedCategories: { value: string; count: number }[];
  /** Different vendors among the good rows. */
  vendors: number;
  /** Set when the import was saved: how many bills. */
  imported: number | null;
}

/** Category names compared loosely: case, "&" vs "and", spaces and punctuation don't matter. */
export const categoryKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '');
const placeKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Zoho's "Being expense booked twds Printing visiting cards" → "Printing visiting cards". */
export const cleanNote = (s: string) =>
  s
    .replace(/^\s*being\s+(?:an?\s+)?(?:expenses?\s+)?(?:booked|paid|payment\s+made)\s+(?:twds\.?|towards|for|to)?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Reads past bills and their cost categories: a CSV or Excel file, including a Zoho Books
 * "Bills" export as it comes (one row per line item; the Account column is the category).
 * With `save`, replaces any earlier import; without, only checks the file. The category
 * can be a category's code, name, Zoho account or one of its other Zoho names.
 */
export async function importPastBills(
  actor: Actor,
  input: string | Buffer | { name: string; data: string | Buffer }[],
  opts: { save: boolean },
): Promise<PastBillsResult> {
  assertAdmin(actor);
  const files = Array.isArray(input) ? input : [{ name: '', data: input }];
  const tables = files.map((f) => {
    const label = files.length > 1 ? `${f.name}: ` : '';
    try {
      const t = readCsv(f.data, { required: ['vendor_name'], maxRows: MAX_PAST_BILLS });
      const categoryCols = ['category', 'cost_category', 'account'].filter((c) => t.columns.includes(c));
      if (categoryCols.length === 0) throw badRequest('The file needs a “category” column (or “Account”, as in a Zoho Books export).');
      // A Zoho Books export has one row per line item; lines of the same bill are merged.
      return { ...t, categoryCols, zoho: t.columns.includes('bill_id') && t.columns.includes('item_total'), label, fileNo: files.indexOf(f) };
    } catch (err) {
      if (err instanceof Error && label) err.message = `${label}${err.message}`;
      throw err;
    }
  });
  if (tables.reduce((n, t) => n + t.rows.length, 0) > MAX_PAST_BILLS) throw badRequest(`Import up to ${MAX_PAST_BILLS.toLocaleString('en-IN')} rows at a time.`);

  const categories = await CostCategory.find({ status: 'active' }).select('code name zohoAccount otherZohoNames').lean();
  const catBy = new Map<string, Id>();
  for (const c of categories) for (const k of [c.code, c.name, c.zohoAccount ?? '', ...(c.otherZohoNames ?? [])]) if (k) catBy.set(categoryKey(k), c._id);
  const centres = await CostCentre.find({}).select('code name').lean();
  const centreBy = new Map<string, Id>();
  for (const c of centres) for (const k of [c.code, c.name]) centreBy.set(placeKey(k), c._id);

  const errors: PastBillsResult['errors'] = [];
  const unmatched = new Map<string, number>();
  const bills = new Map<string, Record<string, unknown> & { parts: Set<string> }>();
  const vendors = new Set<string>();
  let ready = 0;
  let total = 0;
  for (const { rows, categoryCols, zoho, label, fileNo } of tables) for (const { row, values } of rows) {
    total += 1;
    const problems: string[] = [];
    const vendorName = cell(values, 'vendor_name', 'vendor').slice(0, 200);
    if (!vendorName) problems.push('Vendor name is empty.');
    const categoryText = cell(values, ...categoryCols);
    const categoryId = categoryText ? catBy.get(categoryKey(categoryText)) : undefined;
    if (!categoryText) problems.push('Category is empty.');
    else if (!categoryId) {
      problems.push(`No active category matches “${categoryText}”.`);
      unmatched.set(categoryText, (unmatched.get(categoryText) ?? 0) + 1);
    }
    const dateText = cell(values, 'bill_date', 'invoice_date', 'date');
    const date = dateText ? (excelDate(dateText) ?? parseDate(dateText)) : null;
    if (dateText && !date) problems.push(`Can’t read the date “${dateText}” (use DD/MM/YYYY).`);
    const amountText = zoho ? cell(values, 'item_total') : cell(values, 'amount', 'total', 'bill_amount');
    const amount = amountText ? toPaise(amountText.replace(/[₹,\s]/g, '')) : null;
    if (amountText && amount == null) problems.push(`Can’t read the amount “${amountText}”.`);
    if (problems.length) {
      errors.push({ row, message: label + problems.join(' ') });
      continue;
    }
    ready += 1;
    // Not needed for learning, so a GSTIN or cost centre that doesn't check out is simply left blank.
    const gstinText = cell(values, 'gstin', 'vendor_gstin', 'gst_identification_number_gstin').toUpperCase().replace(/\s+/g, '');
    const gstin = GSTIN_RE.test(gstinText) ? gstinText : '';
    const centreText = cell(values, 'cost_centre', 'cost_center', 'centre', 'cf_cost_center');
    const costCentreId = centreText ? centreBy.get(placeKey(centreText)) : undefined;
    const part = cell(values, 'description', 'item_description', 'items', 'item_name', 'narration') || cleanNote(cell(values, 'vendor_notes', 'notes'));
    vendors.add(gstin || vendorNameKey(vendorName));

    const key = zoho ? `${cell(values, 'bill_id')}|${String(categoryId)}` : `${fileNo}:${row}`;
    const bill = bills.get(key);
    if (bill) {
      if (part) bill.parts.add(part);
      if (amount != null) bill.amount = ((bill.amount as number | null) ?? 0) + amount;
      continue;
    }
    bills.set(key, {
      source: 'import',
      vendorName,
      vendorKey: vendorNameKey(vendorName),
      gstin,
      parts: new Set(part ? [part] : []),
      amount,
      // Undated rows count as a year old, so they never outweigh recent bills.
      date: date ?? new Date(Date.now() - 365 * DAY),
      categoryId,
      costCentreId,
    });
  }
  const good = [...bills.values()].map(({ parts, ...b }) => ({ ...b, description: [...parts].join('; ').slice(0, 300) }));

  let imported: number | null = null;
  if (opts.save) {
    await CategoryExample.deleteMany({ source: 'import' });
    for (let i = 0; i < good.length; i += 1000) await CategoryExample.insertMany(good.slice(i, i + 1000), { ordered: false });
    imported = good.length;
    await audit(actor, 'learning', null, 'imported', `Imported ${good.length} past bills for category learning${errors.length ? ` (${errors.length} rows left out)` : ''}`);
  }
  return {
    total,
    ready,
    bills: good.length,
    errors: errors.slice(0, 200),
    errorCount: errors.length,
    unmatchedCategories: [...unmatched.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count })),
    vendors: vendors.size,
    imported,
  };
}

/* ------------------------------------------------------------------ */
/* How well it works                                                   */
/* ------------------------------------------------------------------ */

export interface CategoryScore {
  categoryId: string;
  code: string;
  name: string;
  tested: number;
  suggested: number;
  correct: number;
}

export interface AccuracyCheck {
  /** Past bills held back and predicted. */
  tested: number;
  /** Of those, how many the vendor's history alone gave a suggestion for. */
  suggested: number;
  correct: number;
  /** Held-back bills whose vendor had no earlier bills. */
  newVendors: number;
  byCategory: CategoryScore[];
  /** Most common mix-ups: booked as `actual`, suggested `predicted`. */
  confusions: { actual: string; predicted: string; count: number }[];
  /** The full suggestion (with the AI) tried on a sample of the bills history couldn't settle. */
  ai: { tried: number; correct: number } | null;
}

export const accuracyInput = z.object({ aiSample: z.coerce.number().int().min(0).max(100).default(0) });

/**
 * Holds back the most recent 20% of the examples, predicts their categories from the
 * older 80%, and reports how often it was right. With `aiSample`, also runs the full
 * suggestion (AI included) on that many held-back bills history couldn't settle.
 */
export async function checkAccuracy(actor: Actor, input: z.input<typeof accuracyInput> = {}): Promise<AccuracyCheck> {
  assertAdmin(actor);
  const { aiSample } = accuracyInput.parse(input);
  const categories = await CostCategory.find({ status: 'active' }).select('code name description').lean();
  const validIds = new Set(categories.map((c) => String(c._id)));
  const all = await CategoryExample.find({}).sort({ date: 1 }).select('source categoryId date gstin vendorKey vendorId vendorName description amount').lean();
  const cut = Math.floor(all.length * 0.8);
  const train = all.slice(0, cut);
  const test = all.slice(cut).filter((t) => validIds.has(String(t.categoryId)));

  const byGstin = new Map<string, typeof train>();
  const byKey = new Map<string, typeof train>();
  for (const e of train) {
    if (e.gstin) byGstin.set(e.gstin, [...(byGstin.get(e.gstin) ?? []), e]);
    if (e.vendorKey) byKey.set(e.vendorKey, [...(byKey.get(e.vendorKey) ?? []), e]);
  }

  const scores = new Map<string, CategoryScore>(
    categories.map((c) => [String(c._id), { categoryId: String(c._id), code: c.code, name: c.name, tested: 0, suggested: 0, correct: 0 }]),
  );
  const confusions = new Map<string, number>();
  let suggested = 0;
  let correct = 0;
  let newVendors = 0;
  const unsettled: typeof test = [];
  for (const t of test) {
    const seen = new Map<string, (typeof train)[number]>();
    for (const e of [...(t.gstin ? (byGstin.get(t.gstin) ?? []) : []), ...(t.vendorKey ? (byKey.get(t.vendorKey) ?? []) : [])]) seen.set(String(e._id), e);
    const vote: HistoryVote | null = voteHistory(toPast([...seen.values()], t.date), validIds);
    const actual = String(t.categoryId);
    const score = scores.get(actual)!;
    score.tested += 1;
    if (seen.size === 0) newVendors += 1;
    if (!vote?.confidence) {
      unsettled.push(t);
      continue;
    }
    suggested += 1;
    score.suggested += 1;
    if (vote.categoryId === actual) {
      correct += 1;
      score.correct += 1;
    } else {
      const k = `${actual}>${vote.categoryId}`;
      confusions.set(k, (confusions.get(k) ?? 0) + 1);
    }
  }

  let ai: AccuracyCheck['ai'] = null;
  if (aiSample > 0 && unsettled.length > 0) {
    const sample = spread(unsettled, aiSample);
    const holdOut = test.map((t) => t._id);
    let aiCorrect = 0;
    let tried = 0;
    for (const t of sample) {
      const reading = readingFor(t);
      const s = await suggestForBill({ vendor: null, reading, categories, asOf: t.date, exclude: holdOut });
      tried += 1;
      if (s?.categoryId === String(t.categoryId)) aiCorrect += 1;
    }
    ai = { tried, correct: aiCorrect };
  }

  const codeOf = new Map(categories.map((c) => [String(c._id), c.code]));
  await audit(actor, 'learning', null, 'checked', `Checked category suggestions on ${test.length} past bills: ${correct} of ${suggested} right`);
  return {
    tested: test.length,
    suggested,
    correct,
    newVendors,
    byCategory: [...scores.values()].filter((s) => s.tested > 0).sort((a, b) => b.tested - a.tested),
    confusions: [...confusions.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([k, count]) => {
        const [a, p] = k.split('>');
        return { actual: codeOf.get(a) ?? '?', predicted: codeOf.get(p) ?? '?', count };
      }),
    ai,
  };
}

/** Up to n items spread evenly across the list. */
function spread<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  const step = items.length / n;
  return Array.from({ length: n }, (_, i) => items[Math.floor(i * step)]);
}

const val = <T>(value: T | null): { value: T | null; confidence: Confidence } => ({ value, confidence: value == null ? 'low' : 'high' });

/** A bill reading built from an example, for testing the suggestion on past bills. */
function readingFor(e: { vendorName?: string | null; gstin?: string | null; description?: string | null; amount?: number | null }): BillReading {
  return {
    vendorName: val(e.vendorName || null),
    gstin: val(e.gstin || null),
    vendorState: val(null),
    billedTo: val(null),
    billedToGstin: val(null),
    billedToState: val(null),
    invoiceNo: val(null),
    invoiceDate: val(null),
    dueDate: val(null),
    base: val(null),
    cgst: val(null),
    sgst: val(null),
    igst: val(null),
    total: val(e.amount ?? null),
    category: val(null),
    items: val(e.description || null),
  };
}

export interface LearningOverview {
  imported: number;
  fromPaidBills: number;
  vendors: number;
  /** Paid bills not yet learned from (paid before learning was added). */
  paidNotLearned: number;
  /** Paid bills in the last 90 days: how often the suggestion was kept. */
  live: { suggested: number; kept: number; byCategory: CategoryScore[] };
}

export async function learningOverview(actor: Actor): Promise<LearningOverview> {
  assertAdmin(actor);
  const since = new Date(Date.now() - 90 * DAY);
  const [imported, fromPaidBills, gstins, keys, known, recent, categories] = await Promise.all([
    CategoryExample.countDocuments({ source: 'import' }),
    CategoryExample.countDocuments({ source: 'bill' }),
    CategoryExample.distinct('gstin', { gstin: { $gt: '' } }),
    CategoryExample.distinct('vendorKey', { gstin: '' }),
    CategoryExample.distinct('billId', { source: 'bill' }),
    CategoryExample.find({ source: 'bill', updatedAt: { $gte: since } }).select('categoryId suggestedCategoryId').lean(),
    CostCategory.find({}).select('code name').lean(),
  ]);
  const paidNotLearned = await Bill.countDocuments({ status: 'paid', categoryId: { $exists: true }, _id: { $nin: known } });
  const scores = new Map<string, CategoryScore>();
  for (const c of categories) scores.set(String(c._id), { categoryId: String(c._id), code: c.code, name: c.name, tested: 0, suggested: 0, correct: 0 });
  let suggested = 0;
  let kept = 0;
  for (const r of recent) {
    const s = scores.get(String(r.categoryId));
    if (s) s.tested += 1;
    if (!r.suggestedCategoryId) continue;
    suggested += 1;
    if (s) s.suggested += 1;
    if (String(r.suggestedCategoryId) === String(r.categoryId)) {
      kept += 1;
      if (s) s.correct += 1;
    }
  }
  return {
    imported,
    fromPaidBills,
    vendors: gstins.length + keys.length,
    paidNotLearned,
    live: { suggested, kept, byCategory: [...scores.values()].filter((s) => s.tested > 0).sort((a, b) => b.tested - a.tested) },
  };
}
