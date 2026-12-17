import { z } from 'zod';
import { findState, stateOfGstin } from '@/domain/gstStates';
import { parseCompany, type Company, type Confidence } from '@/domain/types';
import { config, isExtractionConfigured } from '@/lib/config';
import { parseDate } from '@/lib/dates';
import { unavailable } from '@/lib/errors';
import { logError } from '@/lib/log';
import { toPaise } from '@/lib/money';

/**
 * Reading bills and approvals with Gemini. The model returns raw strings with a
 * confidence for each; we normalise them (amounts to paise, dates to UTC days) here,
 * so the rest of the app never trusts model output directly.
 */

export type Generate = (input: { mimeType: string; data: Buffer | null; text: string | null; prompt: string; schema: object }) => Promise<string>;

const conf = z.enum(['high', 'medium', 'low']).catch('low');
const field = z.object({ value: z.string().nullable().catch(null), confidence: conf }).nullable().catch(null);

const BILL_FIELDS = ['vendorName', 'gstin', 'vendorState', 'billedToName', 'billedToGstin', 'billedToState', 'invoiceNo', 'invoiceDate', 'dueDate', 'base', 'cgst', 'sgst', 'igst', 'total', 'category', 'items'] as const;
const billRaw = z.object(Object.fromEntries(BILL_FIELDS.map((f) => [f, field.optional()])) as Record<(typeof BILL_FIELDS)[number], z.ZodOptional<typeof field>>);

export interface ReadValue<T> {
  value: T | null;
  confidence: Confidence;
}

export interface BillReading {
  vendorName: ReadValue<string>;
  gstin: ReadValue<string>;
  /** Two-letter state code of the vendor's address on the bill (source of supply). */
  vendorState: ReadValue<string>;
  /** The company named in Bill To, and its GSTIN and address state as printed. */
  billedTo: ReadValue<Company>;
  billedToGstin: ReadValue<string>;
  billedToState: ReadValue<string>;
  invoiceNo: ReadValue<string>;
  invoiceDate: ReadValue<string>; // ISO yyyy-mm-dd
  dueDate: ReadValue<string>;
  base: ReadValue<number>;
  cgst: ReadValue<number>;
  sgst: ReadValue<number>;
  igst: ReadValue<number>;
  total: ReadValue<number>;
  /** The model's guess at a category name, matched to our categories later. */
  category: ReadValue<string>;
  /** A short summary of what was bought; the category suggestion learns from it. */
  items: ReadValue<string>;
}

const fieldSchema = {
  type: 'object',
  properties: { value: { type: 'string', nullable: true }, confidence: { type: 'string', enum: ['high', 'medium', 'low'] } },
  required: ['value', 'confidence'],
};

const BILL_PROMPT = `You read Indian vendor invoices (GST bills) for a school group's accounts team.
Return JSON with these fields, each as {"value": string|null, "confidence": "high"|"medium"|"low"}:
- vendorName: the seller's legal name (not the buyer)
- gstin: the seller's 15-character GSTIN
- vendorState: the Indian state in the seller's address, e.g. "Tamil Nadu"
- billedToName: the buyer's name in "Bill To" / "Billed To" / "Buyer", e.g. "Kid-O Education Pvt Ltd" or "Amelio Early Education Pvt Ltd" (not a "Ship To" party)
- billedToGstin: the buyer's 15-character GSTIN printed in the Bill To section
- billedToState: the Indian state in the Bill To address
- invoiceNo: the invoice / bill number
- invoiceDate and dueDate: as YYYY-MM-DD (dates are day-first in India)
- base: taxable value before GST
- cgst, sgst, igst: tax amounts (use "0" when not charged)
- total: invoice total payable
- category: one or two words for what was bought, chosen from: {categories}
- items: what was bought, as a short summary of the line items (at most 20 words), e.g. "AC servicing for 4 units, gas refill"
Amounts are plain numbers without currency symbols or commas, e.g. "33900.00".
Use null when a value isn't on the document. Use "low" confidence when the text is unclear or you are guessing.`;

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function str(f: z.infer<typeof field> | undefined, clean = (s: string) => s.trim()): ReadValue<string> {
  const v = f?.value ? clean(f.value) : null;
  return { value: v || null, confidence: v ? (f?.confidence ?? 'low') : 'low' };
}
function money(f: z.infer<typeof field> | undefined): ReadValue<number> {
  const v = toPaise(f?.value ?? null);
  return { value: v !== null && v >= 0 ? v : null, confidence: v !== null ? (f?.confidence ?? 'low') : 'low' };
}
function date(f: z.infer<typeof field> | undefined): ReadValue<string> {
  const v = iso(parseDate(f?.value ?? null));
  return { value: v, confidence: v ? (f?.confidence ?? 'low') : 'low' };
}

const cleanGstin = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, '');
function state(f: z.infer<typeof field> | undefined): ReadValue<string> {
  const v = findState(f?.value)?.code ?? null;
  return { value: v, confidence: v ? (f?.confidence ?? 'low') : 'low' };
}
function company(f: z.infer<typeof field> | undefined): ReadValue<Company> {
  const v = parseCompany(f?.value);
  return { value: v, confidence: v ? (f?.confidence ?? 'low') : 'low' };
}

export function normaliseBillReading(json: unknown): BillReading {
  const raw = billRaw.parse(json && typeof json === 'object' ? json : {});
  const gstin = str(raw.gstin, cleanGstin);
  // The vendor's address gives the source of supply; failing that, the state its GSTIN is registered in.
  const vendorState = state(raw.vendorState);
  const gstinState = stateOfGstin(gstin.value)?.code ?? null;
  return {
    vendorName: str(raw.vendorName),
    gstin,
    vendorState: vendorState.value || !gstinState ? vendorState : { value: gstinState, confidence: 'medium' },
    billedTo: company(raw.billedToName),
    billedToGstin: str(raw.billedToGstin, cleanGstin),
    billedToState: state(raw.billedToState),
    invoiceNo: str(raw.invoiceNo),
    invoiceDate: date(raw.invoiceDate),
    dueDate: date(raw.dueDate),
    base: money(raw.base),
    cgst: money(raw.cgst),
    sgst: money(raw.sgst),
    igst: money(raw.igst),
    total: money(raw.total),
    category: str(raw.category),
    items: str(raw.items, (x) => x.trim().replace(/\s+/g, ' ').slice(0, 300)),
  };
}

let generateImpl: Generate | null = null;

/** For tests: replace the model call. */
export function setGenerate(fn: Generate | null) {
  generateImpl = fn;
}

async function defaultGenerate(input: Parameters<Generate>[0]): Promise<string> {
  const c = config();
  const { GoogleGenAI } = await import('@google/genai');
  const ai =
    c.GOOGLE_GENAI_USE_VERTEXAI === 'true'
      ? new GoogleGenAI({ vertexai: true, project: c.GOOGLE_CLOUD_PROJECT, location: c.GOOGLE_CLOUD_LOCATION })
      : new GoogleGenAI({ apiKey: c.GEMINI_API_KEY });
  const parts: { text?: string; inlineData?: { mimeType: string; data: string } }[] = [];
  if (input.data) parts.push({ inlineData: { mimeType: input.mimeType, data: input.data.toString('base64') } });
  if (input.text) parts.push({ text: `Document text:\n${input.text.slice(0, 30_000)}` });
  parts.push({ text: input.prompt });
  const res = await ai.models.generateContent({
    model: c.GEMINI_MODEL,
    contents: [{ role: 'user', parts }],
    config: { responseMimeType: 'application/json', responseSchema: input.schema as never, temperature: 0 },
  });
  return res.text ?? '{}';
}

function generator(): Generate {
  if (generateImpl) return generateImpl;
  if (!isExtractionConfigured()) throw unavailable('Bill reading isn’t set up yet. Enter the details by hand.');
  return defaultGenerate;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    return {};
  }
}

const READABLE = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];

export async function readBill(file: { contentType: string; data: Buffer }, categoryNames: string[]): Promise<BillReading> {
  const generate = generator();
  if (!READABLE.includes(file.contentType)) throw unavailable('Only PDFs and photos can be read.');
  const schema = { type: 'object', properties: Object.fromEntries(BILL_FIELDS.map((f) => [f, fieldSchema])) };
  const prompt = BILL_PROMPT.replace('{categories}', categoryNames.join(', ') || 'any');
  try {
    const text = await generate({ mimeType: file.contentType, data: file.data, text: null, prompt, schema });
    return normaliseBillReading(parseJson(text));
  } catch (err) {
    logError('Bill reading failed', err);
    throw unavailable(modelProblem(err) ?? 'We couldn’t read this bill. Try again, or enter the details by hand.');
  }
}

/**
 * A plain-language message when Google refused the request for a setup reason
 * (billing, key, quota), so people know it isn't their bill. Null for other failures.
 */
export function modelProblem(err: unknown): string | null {
  const e = err as { status?: unknown; message?: unknown } | null;
  const status = Number(e?.status);
  const text = typeof e?.message === 'string' ? e.message : '';
  const manual = ' Enter the details by hand for now, and tell your admin.';
  if (/billing|free tier is not available/i.test(text)) return `Bill reading is switched off: the Gemini account needs billing set up.${manual}`;
  if (status === 401 || /API key not valid|API_KEY_INVALID/i.test(text)) return `Bill reading is switched off: the Gemini API key isn’t valid.${manual}`;
  if (status === 403) return `Bill reading is switched off: Google refused access to Gemini.${manual}`;
  if (status === 429 || /quota|RESOURCE_EXHAUSTED/i.test(text)) return 'Bill reading is busy right now (usage limit reached). Try again in a few minutes, or enter the details by hand.';
  return null;
}

/* ---------------- Earlier approvals: email or PO ---------------- */

export interface ApprovalReading {
  kind: 'email' | 'po';
  ref: ReadValue<string>; // PO number
  amount: ReadValue<number>;
  approvedBy: ReadValue<string>;
  approvedOn: ReadValue<string>;
  purpose: ReadValue<string>;
  vendorName: ReadValue<string>;
}

const APPROVAL_PROMPT = `You read an approval for a purchase at an Indian school group.
It is either an email in which someone approves spending, or a purchase order (PO).
Return JSON fields, each {"value": string|null, "confidence": "high"|"medium"|"low"}:
- kind: "email" or "po"
- ref: the PO number (null for emails)
- amount: the approved or PO amount as a plain number, e.g. "150000"
- approvedBy: the person who approved, or who raised the PO
- approvedOn: date as YYYY-MM-DD
- purpose: a short description of what is approved, under 12 words
- vendorName: the vendor, if named`;

/** Pulls the text out of an .eml or .msg email so the model (or a person) can read it. */
export async function emailText(file: { contentType: string; data: Buffer }): Promise<{ from: string; date: string | null; subject: string; text: string } | null> {
  if (file.contentType === 'message/rfc822') {
    const { simpleParser } = await import('mailparser');
    const mail = await simpleParser(file.data);
    return { from: mail.from?.value?.[0]?.name || mail.from?.value?.[0]?.address || '', date: iso(mail.date ?? null), subject: mail.subject ?? '', text: mail.text ?? '' };
  }
  if (file.contentType === 'application/vnd.ms-outlook') {
    const { default: MsgReader } = await import('@kenjiuno/msgreader');
    const bytes = file.data.buffer.slice(file.data.byteOffset, file.data.byteOffset + file.data.byteLength) as ArrayBuffer;
    const info = new MsgReader(bytes).getFileData();
    const sent = info.messageDeliveryTime || info.clientSubmitTime;
    return { from: info.senderName || info.senderEmail || '', date: iso(sent ? new Date(sent) : null), subject: info.subject ?? '', text: info.body ?? '' };
  }
  return null;
}

export async function readApproval(file: { contentType: string; data: Buffer }): Promise<ApprovalReading> {
  const email = await emailText(file);
  const fallback: ApprovalReading = {
    kind: email ? 'email' : 'po',
    ref: { value: null, confidence: 'low' },
    amount: { value: null, confidence: 'low' },
    approvedBy: { value: email?.from || null, confidence: email?.from ? 'medium' : 'low' },
    approvedOn: { value: email?.date ?? null, confidence: email?.date ? 'high' : 'low' },
    purpose: { value: email?.subject || null, confidence: email?.subject ? 'medium' : 'low' },
    vendorName: { value: null, confidence: 'low' },
  };
  if (!isExtractionConfigured() && !generateImpl) return fallback;

  const schema = {
    type: 'object',
    properties: { kind: fieldSchema, ref: fieldSchema, amount: fieldSchema, approvedBy: fieldSchema, approvedOn: fieldSchema, purpose: fieldSchema, vendorName: fieldSchema },
  };
  try {
    const text = await generator()({
      mimeType: email ? 'text/plain' : file.contentType,
      data: email ? null : file.data,
      text: email ? `From: ${email.from}\nDate: ${email.date}\nSubject: ${email.subject}\n\n${email.text}` : null,
      prompt: APPROVAL_PROMPT,
      schema,
    });
    const raw = z.record(z.string(), field.optional()).parse(parseJson(text));
    const kind = raw.kind?.value?.toLowerCase().includes('po') ? 'po' : email ? 'email' : fallback.kind;
    const pick = (a: ReadValue<string>, b: ReadValue<string>) => (a.value ? a : b);
    return {
      kind,
      ref: str(raw.ref),
      amount: money(raw.amount),
      approvedBy: pick(str(raw.approvedBy), fallback.approvedBy),
      approvedOn: pick(date(raw.approvedOn), fallback.approvedOn),
      purpose: pick(str(raw.purpose), fallback.purpose),
      vendorName: str(raw.vendorName),
    };
  } catch (err) {
    logError('Approval reading failed', err);
    return fallback;
  }
}

/* ------------------------------------------------------------------ */
/* Cost category                                                       */
/* ------------------------------------------------------------------ */

export interface CategoryChoice {
  code: string;
  name: string;
  description: string;
}

export interface ClassifyInput {
  bill: { vendorName: string; items: string; amount: number | null };
  categories: CategoryChoice[];
  /** How this vendor's earlier bills were booked: category code → number of bills. */
  vendorHistory: { code: string; count: number }[];
  /** Similar earlier bills (by description) and how they were booked. */
  examples: { vendorName: string; description: string; code: string }[];
}

const CLASSIFY_PROMPT = `You assign a cost category to a vendor bill for the accounts team of a group of Indian preschools (Kido Schools).

Categories (code: name. what goes here):
{categories}

The bill:
- Vendor: {vendor}
- What was bought: {items}
- Amount: {amount}

How this vendor's earlier bills were booked: {history}

Similar earlier bills and how they were booked (descriptions of older bills may be rough):
{examples}

Return JSON {"code": the code of the best category, "confidence": "high"|"medium"|"low"}.
Prefer how this vendor was booked before, unless what was bought clearly belongs elsewhere.
Use "high" only when the bill clearly fits one category, and "low" when you are guessing.`;

/**
 * Asks Gemini for the cost category, giving it the category descriptions, the vendor's
 * history and similar past bills. Returns null when it can't say (or isn't set up);
 * a failure here never stops a bill being read.
 */
export async function classifyCategory(input: ClassifyInput): Promise<{ code: string; confidence: Confidence } | null> {
  if (!generateImpl && !isExtractionConfigured()) return null;
  const codes = input.categories.map((c) => c.code);
  if (codes.length === 0) return null;
  const rupees = input.bill.amount != null ? `₹${(input.bill.amount / 100).toLocaleString('en-IN')}` : 'not known';
  const prompt = CLASSIFY_PROMPT.replace('{categories}', input.categories.map((c) => `- ${c.code}: ${c.name}.${c.description ? ` ${c.description}` : ''}`).join('\n'))
    .replace('{vendor}', input.bill.vendorName || 'not known')
    .replace('{items}', input.bill.items || 'not known')
    .replace('{amount}', rupees)
    .replace('{history}', input.vendorHistory.length ? input.vendorHistory.map((h) => `${h.code} × ${h.count}`).join(', ') : 'no earlier bills from this vendor')
    .replace('{examples}', input.examples.length ? input.examples.map((e) => `- ${e.vendorName}: ${e.description} → ${e.code}`).join('\n') : '- none');
  const schema = {
    type: 'object',
    properties: { code: { type: 'string', enum: codes }, confidence: { type: 'string', enum: ['high', 'medium', 'low'] } },
    required: ['code', 'confidence'],
  };
  try {
    const raw = parseJson(await generator()({ mimeType: 'text/plain', data: null, text: null, prompt, schema }));
    const parsed = z.object({ code: z.string(), confidence: conf }).safeParse(raw);
    if (!parsed.success) return null;
    const code = parsed.data.code.trim().toUpperCase();
    return codes.includes(code) ? { code, confidence: parsed.data.confidence } : null;
  } catch (err) {
    logError('Category suggestion failed', err);
    return null;
  }
}
