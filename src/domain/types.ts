/** Shared domain vocabulary used by models, services, API and UI. */

export const ROLES = ['requester', 'approver_l1', 'approver_l2', 'finance', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  requester: 'Requester',
  approver_l1: 'Approver L1',
  approver_l2: 'Approver L2',
  finance: 'Finance',
  admin: 'Admin',
};

export const BILL_STATUSES = [
  'draft',
  'sent_back',
  'awaiting_l1',
  'awaiting_l2',
  'awaiting_finance',
  'scheduled',
  'paid',
  'rejected',
] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];

export const STATUS_LABELS: Record<BillStatus, string> = {
  draft: 'Draft',
  sent_back: 'Sent back',
  awaiting_l1: 'Awaiting L1',
  awaiting_l2: 'Awaiting L2',
  awaiting_finance: 'Awaiting Finance',
  scheduled: 'Scheduled',
  paid: 'Paid',
  rejected: 'Rejected',
};

/** Submitted and still moving through approval or payment. */
export const IN_PROCESS_STATUSES: BillStatus[] = ['awaiting_l1', 'awaiting_l2', 'awaiting_finance', 'scheduled'];

export type Confidence = 'high' | 'medium' | 'low';

export const AMOUNT_FIELDS = ['base', 'cgst', 'sgst', 'igst', 'total'] as const;
export type AmountField = (typeof AMOUNT_FIELDS)[number];

export const META_FIELDS = ['vendorName', 'gstin', 'invoiceNo', 'invoiceDate'] as const;
export type MetaField = (typeof META_FIELDS)[number];

export type ReadField = MetaField | AmountField | 'dueDate';

export type SplitMethod = 'equal' | 'pct' | 'amount';

export type EnvelopeKind = 'email' | 'po';

export type VendorStatus = 'to_verify' | 'verified' | 'blocked';

export type CostCentreType = 'Centre' | 'Region' | 'Head office';

export type Decision = 'approve' | 'send_back' | 'reject';

export const TDS_SECTIONS = ['194C', '194J', '194I', '194H', '194Q', 'none'] as const;
export type TdsSection = (typeof TDS_SECTIONS)[number];

export const TDS_SECTION_LABELS: Record<TdsSection, string> = {
  '194C': '194C · Contractors and services',
  '194J': '194J · Professional or technical fees',
  '194I': '194I · Rent',
  '194H': '194H · Commission',
  '194Q': '194Q · Purchase of goods',
  none: 'No TDS',
};

/** The two companies bills are billed to; each has its own Zoho Books organisation and bank account. */
export const COMPANIES = ['kido', 'amelio'] as const;
export type Company = (typeof COMPANIES)[number];

export const COMPANY_LABELS: Record<Company, string> = {
  kido: 'Kid-O Education',
  amelio: 'Amelio Early Education',
};

/** Cost centre codes start with K (Kid-O) or A (Amelio). */
export function companyOfCentreCode(code: string | null | undefined): Company | null {
  const first = (code ?? '').trim().charAt(0).toUpperCase();
  return first === 'K' ? 'kido' : first === 'A' ? 'amelio' : null;
}

/** Reads a company from text such as "Kid-O Education Pvt Ltd", "Amelio", "K" or "A". */
export function parseCompany(text: string | null | undefined): Company | null {
  const t = (text ?? '').trim().toLowerCase();
  if (!t) return null;
  const amelio = /amelio/.test(t) || t === 'a';
  const kido = /kid[\s-]*o\b|kidoschools|kido/.test(t) || t === 'k';
  return amelio === kido ? null : amelio ? 'amelio' : 'kido';
}
