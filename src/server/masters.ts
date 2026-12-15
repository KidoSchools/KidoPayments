import { z } from 'zod';
import { canManageMasters } from '@/domain/access';
import { cell, issuesText, readCsv } from '@/lib/csv';
import { conflict, forbidden, notFound } from '@/lib/errors';
import { CATEGORY_TYPES, CENTRE_TYPES, CostCategory, CostCentre, MASTER_STATUSES } from '@/models/Masters';
import { audit } from './audit';
import type { Actor } from './context';

const code = z
  .string()
  .trim()
  .min(1, 'Enter a code.')
  .max(20, 'Keep the code under 20 characters.')
  .regex(/^[A-Za-z0-9-_/]+$/, 'Use letters, numbers and dashes only.')
  .transform((s) => s.toUpperCase());

export const centreInput = z.object({
  code,
  name: z.string().trim().min(1, 'Enter a name.').max(100),
  type: z.enum(CENTRE_TYPES).default('centre'),
  status: z.enum(MASTER_STATUSES).default('active'),
});

export const categoryInput = z.object({
  code,
  name: z.string().trim().min(1, 'Enter a name.').max(100),
  zohoAccount: z.string().trim().max(100).default(''),
  description: z.string().trim().max(300, 'Keep the description under 300 characters.').default(''),
  /** Other Zoho Books names for this category: a list, or text split on ";" or new lines. */
  otherZohoNames: z
    .preprocess(
      (v) => (typeof v === 'string' ? v.split(/[;\n]/) : v),
      z.array(z.string().trim().max(100, 'Keep each Zoho name under 100 characters.')).max(20, 'List up to 20 other Zoho names.'),
    )
    .transform((names) => [...new Set(names.filter(Boolean))])
    .default([]),
  type: z.enum(CATEGORY_TYPES).default('operating'),
  status: z.enum(MASTER_STATUSES).default('active'),
});

type Kind = 'centre' | 'category';
const modelOf = (kind: Kind) => (kind === 'centre' ? CostCentre : CostCategory) as typeof CostCentre;
const entityOf = (kind: Kind): 'cost_centre' | 'cost_category' => (kind === 'centre' ? 'cost_centre' : 'cost_category');
const labelOf = (kind: Kind) => (kind === 'centre' ? 'cost centre' : 'cost category');

export async function listMasters(kind: Kind, opts: { activeOnly?: boolean } = {}) {
  return modelOf(kind)
    .find(opts.activeOnly ? { status: 'active' } : {})
    .sort({ status: 1, code: 1 })
    .lean();
}

export async function saveMaster(actor: Actor, kind: Kind, input: unknown, id?: string) {
  if (!canManageMasters(actor)) throw forbidden();
  const data = (kind === 'centre' ? centreInput : categoryInput).parse(input);
  const Model = modelOf(kind);
  const clash = await Model.findOne({ code: data.code, ...(id ? { _id: { $ne: id } } : {}) }).lean();
  if (clash) throw conflict(`There’s already a ${labelOf(kind)} with code ${data.code}.`);
  let doc;
  if (id) {
    doc = await Model.findByIdAndUpdate(id, data, { returnDocument: 'after', runValidators: true }).lean();
    if (!doc) throw notFound();
  } else {
    doc = (await Model.create(data)).toObject();
  }
  await audit(actor, entityOf(kind), String(doc._id), id ? 'updated' : 'added', `${id ? 'Updated' : 'Added'} ${labelOf(kind)} ${data.code} · ${data.name}`, data);
  return doc;
}

export interface ImportResult {
  added: number;
  updated: number;
  errors: { row: number; message: string }[];
}

/**
 * Imports a CSV or Excel file with headers code*, name*, type, status (plus zoho_account, other_zoho_names
 * and description for categories).
 * Rows are matched on code: new codes are added, existing ones updated. Nothing is saved if any row is invalid.
 */
export async function importMastersCsv(actor: Actor, kind: Kind, csv: string | Buffer): Promise<ImportResult> {
  if (!canManageMasters(actor)) throw forbidden();
  const { columns, rows: csvRows } = readCsv(csv, { required: ['code', 'name'], maxRows: 2000 });
  // Optional columns left out of the file keep what's already saved (new rows get the defaults).
  const keep = (key: string, ...cols: string[]) => (!cols.some((c) => columns.includes(c)) ? [key] : []);
  const untouched = [
    ...keep('type', 'type'),
    ...keep('status', 'status'),
    ...(kind === 'category' ? [...keep('zohoAccount', 'zoho_account', 'zoho_books_account'), ...keep('description', 'description', 'what_goes_here'), ...keep('otherZohoNames', 'other_zoho_names', 'zoho_aliases')] : []),
  ];

  const schema = kind === 'centre' ? centreInput : categoryInput;
  const rows: { set: Record<string, unknown>; onInsert: Record<string, unknown>; code: string }[] = [];
  const errors: ImportResult['errors'] = [];
  const seen = new Set<string>();
  csvRows.forEach(({ row, values: raw }) => {
    const candidate = {
      code: raw.code,
      name: raw.name,
      type: normaliseType(kind, raw.type),
      status: raw.status?.trim() ? raw.status.trim().toLowerCase() : undefined,
      ...(kind === 'category' ? { zohoAccount: cell(raw, 'zoho_account', 'zoho_books_account'), description: cell(raw, 'description', 'what_goes_here'), otherZohoNames: cell(raw, 'other_zoho_names', 'zoho_aliases') } : {}),
    };
    const result = schema.safeParse(candidate);
    if (!result.success) {
      errors.push({ row, message: issuesText(result.error.issues) });
      return;
    }
    if (seen.has(result.data.code)) {
      errors.push({ row, message: `Code ${result.data.code} appears more than once.` });
      return;
    }
    seen.add(result.data.code);
    const set: Record<string, unknown> = { ...result.data };
    const onInsert: Record<string, unknown> = {};
    for (const k of untouched) {
      onInsert[k] = set[k];
      delete set[k];
    }
    rows.push({ set, onInsert, code: result.data.code });
  });
  if (errors.length) return { added: 0, updated: 0, errors };

  const Model = modelOf(kind);
  const existing = new Set((await Model.find({ code: { $in: rows.map((r) => r.code) } }).select('code').lean()).map((d) => d.code));
  if (rows.length) {
    await Model.bulkWrite(rows.map((r) => ({ updateOne: { filter: { code: r.code }, update: { $set: r.set, $setOnInsert: r.onInsert }, upsert: true } })));
  }
  const updated = rows.filter((r) => existing.has(r.code)).length;
  const result = { added: rows.length - updated, updated, errors: [] };
  await audit(actor, entityOf(kind), null, 'imported', `Imported ${labelOf(kind)}s: ${result.added} added, ${result.updated} updated`);
  return result;
}

function normaliseType(kind: Kind, raw: string | undefined): string | undefined {
  const v = raw?.trim().toLowerCase().replace(/\s+/g, '_');
  if (!v) return undefined;
  if (kind === 'category') return v === 'capex' ? 'capital' : v === 'opex' ? 'operating' : v;
  return v === 'head_office' || v === 'ho' ? 'head_office' : v;
}
