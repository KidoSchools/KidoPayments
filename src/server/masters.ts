import { z } from 'zod';
import { canManageMasters } from '@/domain/access';
import { cell, issuesText, readCsv } from '@/lib/csv';
import { COMPANY_LABELS, companyOfCentreCode, parseCompany } from '@/domain/types';
import { conflict, forbidden, notFound } from '@/lib/errors';
import { CATEGORY_TYPES, CENTRE_TYPES, centreKey, CostCategory, CostCentre, MASTER_STATUSES } from '@/models/Masters';
import { audit } from './audit';
import type { Actor } from './context';

const code = z
  .string()
  .trim()
  .min(1, 'Enter a code.')
  .max(20, 'Keep the code under 20 characters.')
  .regex(/^[A-Za-z0-9-_/]+$/, 'Use letters, numbers and dashes only.')
  .transform((s) => s.toUpperCase());

/** Cost centres are identified by name. The code is an optional label; the company comes from the
 * company column, or else from a code starting with K (Kid-O) or A (Amelio). */
export const centreInput = z
  .object({
    name: z.string().trim().min(1, 'Enter a name.').max(100),
    code: z
      .string()
      .trim()
      .max(20, 'Keep the code under 20 characters.')
      .regex(/^[A-Za-z0-9-_/]*$/, 'Use letters, numbers and dashes only.')
      .transform((s) => s.toUpperCase())
      .default(''),
    company: z.string().trim().optional().nullable(),
    zohoName: z.string().trim().max(100, 'Keep the Zoho name under 100 characters.').default(''),
    type: z.enum(CENTRE_TYPES).default('centre'),
    status: z.enum(MASTER_STATUSES).default('active'),
  })
  // Null company: none given and the code doesn't say; an existing centre then keeps its own.
  .transform((d) => ({ ...d, company: parseCompany(d.company) ?? companyOfCentreCode(d.code), nameKey: centreKey(d.name) }));

const COMPANY_MISSING = `Say which company it belongs to: ${COMPANY_LABELS.kido} or ${COMPANY_LABELS.amelio}.`;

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
  if ('nameKey' in data && !data.company) {
    const current = id ? await CostCentre.findById(id).select('company').lean() : null;
    if (!current?.company) throw new z.ZodError([{ code: 'custom', path: ['company'], message: COMPANY_MISSING, input: undefined }]);
    data.company = current.company as typeof data.company;
  }
  const unique = 'nameKey' in data ? { nameKey: data.nameKey } : { code: data.code };
  const clash = await Model.findOne({ ...unique, ...(id ? { _id: { $ne: id } } : {}) }).lean();
  if (clash) throw conflict('nameKey' in data ? `There’s already a cost centre called ${clash.name}.` : `There’s already a ${labelOf(kind)} with code ${data.code}.`);
  let doc;
  if (id) {
    doc = await Model.findByIdAndUpdate(id, data, { returnDocument: 'after', runValidators: true }).lean();
    if (!doc) throw notFound();
  } else {
    doc = (await Model.create(data)).toObject();
  }
  await audit(actor, entityOf(kind), String(doc._id), id ? 'updated' : 'added', `${id ? 'Updated' : 'Added'} ${labelOf(kind)} ${[data.code, data.name].filter(Boolean).join(' · ')}`, data);
  return doc;
}

export interface ImportResult {
  added: number;
  updated: number;
  errors: { row: number; message: string }[];
}

/**
 * Imports a CSV or Excel file. Cost centres: name*, code, company, zoho_name, type, status, matched on name
 * (so codes can change). Categories: code*, name*, type, status, zoho_account, other_zoho_names and
 * description, matched on code. New rows are added, existing ones updated. Nothing is saved if any row is invalid.
 */
export async function importMastersCsv(actor: Actor, kind: Kind, csv: string | Buffer): Promise<ImportResult> {
  if (!canManageMasters(actor)) throw forbidden();
  const { columns, rows: csvRows } = readCsv(csv, { required: kind === 'centre' ? ['name'] : ['code', 'name'], maxRows: 2000 });
  // Optional columns left out of the file keep what's already saved (new rows get the defaults).
  const keep = (key: string, ...cols: string[]) => (!cols.some((c) => columns.includes(c)) ? [key] : []);
  const untouched = [
    ...keep('type', 'type'),
    ...keep('status', 'status'),
    ...(kind === 'centre' ? [...keep('code', 'code'), ...keep('zohoName', 'zoho_name', 'zoho_tag', 'zoho_books_name')] : []),
    ...(kind === 'category' ? [...keep('zohoAccount', 'zoho_account', 'zoho_books_account'), ...keep('description', 'description', 'what_goes_here'), ...keep('otherZohoNames', 'other_zoho_names', 'zoho_aliases')] : []),
  ];

  const schema = kind === 'centre' ? centreInput : categoryInput;
  const rows: { row: number; set: Record<string, unknown>; onInsert: Record<string, unknown>; key: Record<string, string> }[] = [];
  const errors: ImportResult['errors'] = [];
  const seen = new Set<string>();
  csvRows.forEach(({ row, values: raw }) => {
    const candidate = {
      code: raw.code,
      name: raw.name,
      company: cell(raw, 'company', 'organisation', 'organization', 'entity'),
      ...(kind === 'centre' ? { zohoName: cell(raw, 'zoho_name', 'zoho_tag', 'zoho_books_name') } : {}),
      type: normaliseType(kind, raw.type),
      status: raw.status?.trim() ? raw.status.trim().toLowerCase() : undefined,
      ...(kind === 'category' ? { zohoAccount: cell(raw, 'zoho_account', 'zoho_books_account'), description: cell(raw, 'description', 'what_goes_here'), otherZohoNames: cell(raw, 'other_zoho_names', 'zoho_aliases') } : {}),
    };
    const result = schema.safeParse(candidate);
    if (!result.success) {
      errors.push({ row, message: issuesText(result.error.issues) });
      return;
    }
    const key: Record<string, string> = 'nameKey' in result.data ? { nameKey: result.data.nameKey } : { code: result.data.code };
    const label = 'nameKey' in result.data ? result.data.name : result.data.code;
    const seenKey = Object.values(key)[0];
    if (seen.has(seenKey)) {
      errors.push({ row, message: 'nameKey' in result.data ? `${label} appears more than once.` : `Code ${label} appears more than once.` });
      return;
    }
    seen.add(seenKey);
    const set: Record<string, unknown> = { ...result.data };
    const onInsert: Record<string, unknown> = {};
    for (const k of untouched) {
      onInsert[k] = set[k];
      delete set[k];
    }
    rows.push({ row, set, onInsert, key });
  });

  const Model = modelOf(kind);
  const field = kind === 'centre' ? 'nameKey' : 'code';
  const existing = new Set((await Model.find({ [field]: { $in: rows.map((r) => r.key[field]) } }).select(field).lean()).map((d) => String((d as Record<string, unknown>)[field])));
  // A centre whose company the file doesn't give: an existing one keeps its own; a new one needs it.
  for (const r of rows) {
    if (kind !== 'centre' || r.set.company || r.onInsert.company) continue;
    delete r.set.company;
    if (!existing.has(r.key.nameKey)) errors.push({ row: r.row, message: `company: ${COMPANY_MISSING}` });
  }
  if (errors.length) return { added: 0, updated: 0, errors: errors.sort((a, b) => a.row - b.row) };
  if (rows.length) {
    await Model.bulkWrite(rows.map((r) => ({ updateOne: { filter: r.key, update: { $set: r.set, $setOnInsert: r.onInsert }, upsert: true } })));
  }
  const updated = rows.filter((r) => existing.has(r.key[field])).length;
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
