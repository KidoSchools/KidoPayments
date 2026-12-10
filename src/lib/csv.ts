import Papa from 'papaparse';
import { badRequest } from './errors';

/** Header → snake_case key: "Zoho Books Account*" → "zoho_books_account". */
export const csvKey = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/\*/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

export interface CsvRow {
  /** Spreadsheet row number (the header is row 1). */
  row: number;
  values: Record<string, string>;
}

/**
 * Reads an uploaded CSV (Excel "CSV UTF-8" included). Headers are normalised with csvKey,
 * cells are trimmed. Throws a plain-language error when required columns are missing.
 */
export function readCsv(text: string, opts: { required: string[]; maxRows: number }): { columns: string[]; rows: CsvRow[] } {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: csvKey,
    transform: (v) => (typeof v === 'string' ? v.trim() : v),
  });
  const columns = parsed.meta.fields ?? [];
  const missing = opts.required.filter((c) => !columns.includes(c));
  if (missing.length) throw badRequest(`The file needs ${missing.map((c) => `“${c}”`).join(' and ')} ${missing.length === 1 ? 'column' : 'columns'}.`);
  if (parsed.data.length > opts.maxRows) throw badRequest(`Import up to ${opts.maxRows.toLocaleString('en-IN')} rows at a time.`);
  return { columns, rows: parsed.data.map((values, i) => ({ row: i + 2, values })) };
}

/** First non-empty value among alternative column names. */
export const cell = (values: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) {
    const v = values[k];
    if (v != null && v !== '') return v;
  }
  return '';
};

/** "yes", "y", "true", "1" → true; "no", "n", "false", "0" → false; blank → null. */
export function yesNo(v: string): boolean | null {
  const s = v.trim().toLowerCase();
  if (!s) return null;
  if (['yes', 'y', 'true', '1'].includes(s)) return true;
  if (['no', 'n', 'false', '0'].includes(s)) return false;
  return null;
}

/** Zod issues → one line, e.g. "gstin: Enter a valid 15-character GSTIN." */
export const issuesText = (issues: { path: PropertyKey[]; message: string }[]) =>
  issues.map((x) => (x.path.length ? `${x.path.map(String).join('.')}: ${x.message}` : x.message)).join('; ');
