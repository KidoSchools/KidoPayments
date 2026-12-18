/**
 * The vendor onboarding form (Finance's Excel template, sections A–E) and what's still missing
 * from it. Missing items never stop a bill: they tell the requester and Finance what to collect
 * before the vendor can be verified and paid.
 */

export type BusinessType = 'proprietor' | 'partnership' | 'pvt_ltd' | 'public_ltd' | 'llp' | 'individual' | 'other';
export type EntityType = 'company' | 'firm' | 'individual';

export const BUSINESS_TYPE_LABELS: Record<BusinessType, string> = {
  proprietor: 'Proprietor',
  partnership: 'Partnership',
  pvt_ltd: 'Pvt Ltd',
  public_ltd: 'Public Ltd',
  llp: 'LLP',
  individual: 'Individual',
  other: 'Other',
};

export const PAYMENT_TERMS_LABELS = { advance: 'Advance', monthly: 'Monthly', after_delivery: 'After delivery' } as const;
export type PaymentTermsType = keyof typeof PAYMENT_TERMS_LABELS;

export const VENDOR_DOC_LABELS = {
  pan: 'PAN card',
  gst: 'GST certificate',
  cheque: 'Cancelled cheque',
  msme: 'MSME certificate',
  quotation: 'Quotation / proposal',
  form: 'Signed onboarding form',
  other: 'Other',
} as const;
export type VendorDocKind = keyof typeof VENDOR_DOC_LABELS;

/** The entity type used for TDS rates, from the type of vendor on the form. */
export function entityOfBusiness(type: BusinessType | null | undefined): EntityType | null {
  switch (type) {
    case 'proprietor':
    case 'individual':
      return 'individual';
    case 'partnership':
    case 'llp':
      return 'firm';
    case 'pvt_ltd':
    case 'public_ltd':
      return 'company';
    default:
      return null;
  }
}

export interface OnboardingFacts {
  legalName?: string | null;
  businessType?: string | null;
  natureOfSupply?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pin?: string | null;
  contactName?: string | null;
  designation?: string | null;
  phone?: string | null;
  altContact?: string | null;
  accountsEmail?: string | null;
  pan?: string | null;
  nameAsPerPan?: string | null;
  gstRegistered?: boolean | null;
  gstin?: string | null;
  nameAsPerGst?: string | null;
  gstState?: string | null;
  bank?: { holder?: string | null; account?: string | null; ifsc?: string | null; bankName?: string | null; branch?: string | null; branchAddress?: string | null } | null;
  paymentTermsType?: string | null;
  termsDays?: number | null;
  billingNameAddress?: string | null;
  documents?: { kind: string }[] | null;
}

const blank = (s: unknown) => s == null || String(s).trim() === '';

/** The required (*) items of the onboarding form that are still empty, in form order. */
export function onboardingMissing(v: OnboardingFacts): string[] {
  const out: string[] = [];
  const need = (value: unknown, label: string) => {
    if (blank(value)) out.push(label);
  };
  need(v.legalName, 'Legal business name');
  need(v.businessType, 'Type of vendor');
  need(v.natureOfSupply, 'Nature of services / goods');
  need(v.address, 'Business address');
  need(v.city, 'City');
  need(v.state, 'State');
  need(v.pin, 'PIN code');
  need(v.contactName, 'Contact person');
  need(v.designation, 'Designation');
  need(v.phone, 'Mobile number');
  need(v.accountsEmail, 'Email address');
  need(v.altContact, 'Alternate contact');
  need(v.pan, 'PAN');
  need(v.nameAsPerPan, 'Name as per PAN');
  // GSTIN on the vendor answers "GST registered?" even if nobody ticked it.
  const gstRegistered = v.gstRegistered ?? (blank(v.gstin) ? null : true);
  if (gstRegistered == null) out.push('GST registered (yes / no)');
  if (gstRegistered) {
    need(v.gstin, 'GSTIN');
    need(v.nameAsPerGst, 'Name as per GSTIN');
    need(v.gstState, 'GST registered state');
  }
  need(v.bank?.bankName, 'Bank name');
  need(v.bank?.holder, 'Account holder name');
  need(v.bank?.account, 'Account number');
  need(v.bank?.ifsc, 'IFSC');
  need(v.bank?.branch, 'Branch name');
  need(v.bank?.branchAddress, 'Branch address');
  need(v.paymentTermsType, 'Payment terms');
  if (v.termsDays == null) out.push('Credit period (days)');
  need(v.billingNameAddress, 'Billing name & address');
  const docs = new Set((v.documents ?? []).map((d) => d.kind));
  if (!docs.has('pan')) out.push('PAN card (attachment)');
  if (gstRegistered && !docs.has('gst')) out.push('GST certificate (attachment)');
  if (!docs.has('cheque')) out.push('Cancelled cheque (attachment)');
  return out;
}

/** Whether the vendor has what the bank file needs. */
export const hasBankDetails = (v: OnboardingFacts) => !blank(v.bank?.account) && !blank(v.bank?.ifsc);
