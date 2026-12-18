import { Schema, type InferSchemaType } from 'mongoose';
import { TDS_SECTIONS } from '@/domain/types';
import { modelFor, ObjectId, type Id } from './common';

export const VENDOR_STATUSES = ['to_verify', 'verified', 'blocked'] as const;
export const ENTITY_TYPES = ['company', 'firm', 'individual'] as const;
export const VENDOR_DOC_KINDS = ['pan', 'gst', 'cheque', 'msme', 'quotation', 'form', 'other'] as const;
/** Type of vendor, as on the onboarding form. Sets the entity type used for TDS. */
export const BUSINESS_TYPES = ['proprietor', 'partnership', 'pvt_ltd', 'public_ltd', 'llp', 'individual', 'other'] as const;
export const PAYMENT_TERMS_TYPES = ['advance', 'monthly', 'after_delivery'] as const;
export const VENDOR_SOURCES = ['app', 'bill', 'zoho', 'import'] as const;

const tdsRateSchema = new Schema(
  {
    categoryId: { type: ObjectId, ref: 'CostCategory', default: null },
    section: { type: String, enum: TDS_SECTIONS, required: true },
    rate: { type: Number, required: true, min: 0, max: 100 },
  },
  { _id: false },
);

/** The vendor in one company's Zoho Books, found by "Refresh vendors from Zoho". */
const zohoLinkSchema = new Schema({ contactId: { type: String, required: true }, name: { type: String, default: '' }, by: { type: String, enum: ['gstin', 'pan', 'name', 'zoho', 'app'] } }, { _id: false });

const docSchema = new Schema({ kind: { type: String, enum: VENDOR_DOC_KINDS }, fileId: { type: ObjectId, ref: 'FileObject' } }, { _id: false });

const vendorSchema = new Schema(
  {
    legalName: { type: String, required: true, trim: true },
    tradeName: { type: String, default: '', trim: true },
    businessType: { type: String, enum: [...BUSINESS_TYPES, null], default: null },
    natureOfSupply: { type: String, default: '' },
    gstin: { type: String, trim: true, uppercase: true },
    pan: { type: String, trim: true, uppercase: true },
    entityType: { type: String, enum: ENTITY_TYPES, default: 'company' },
    address: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    pin: { type: String, default: '' },
    contactName: { type: String, default: '' },
    designation: { type: String, default: '' },
    phone: { type: String, default: '' },
    altContact: { type: String, default: '' },
    accountsEmail: { type: String, default: '', lowercase: true, trim: true },
    nameAsPerPan: { type: String, default: '' },
    gstRegistered: { type: Boolean, default: null },
    nameAsPerGst: { type: String, default: '' },
    gstState: { type: String, default: '' },
    msmeNo: { type: String, default: '' },
    tdsRates: { type: [tdsRateSchema], default: [] },
    ldc: {
      number: { type: String },
      rate: { type: Number },
      validUntil: { type: Date },
    },
    bank: {
      holder: { type: String, default: '' },
      account: { type: String, default: '' },
      ifsc: { type: String, default: '', uppercase: true },
      bankName: { type: String, default: '' },
      branch: { type: String, default: '' },
      branchAddress: { type: String, default: '' },
    },
    paymentTermsType: { type: String, enum: [...PAYMENT_TERMS_TYPES, null], default: null },
    billingNameAddress: { type: String, default: '' },
    termsDays: { type: Number, min: 0, max: 365 },
    usualCategoryId: { type: ObjectId, ref: 'CostCategory' },
    msme: { type: Boolean, default: false },
    documents: { type: [docSchema], default: [] },
    status: { type: String, enum: VENDOR_STATUSES, default: 'to_verify', index: true },
    /** Where this vendor is in each company's Zoho Books; a bill is only paid or booked once it's there. */
    zoho: {
      kido: { type: zohoLinkSchema, default: undefined },
      amelio: { type: zohoLinkSchema, default: undefined },
      checkedAt: { type: Date },
      /** When details (address, contacts, bank) were last copied from Zoho Books. */
      detailsAt: { type: Date },
    },
    /** Where the vendor came from: added by Finance, from a bill, from Zoho Books or a CSV import. */
    source: { type: String, enum: VENDOR_SOURCES, default: 'app' },
    createdBy: { type: ObjectId, ref: 'User' },
    verifiedBy: { type: ObjectId, ref: 'User' },
    verifiedAt: { type: Date },
  },
  { timestamps: true },
);
vendorSchema.index({ gstin: 1 }, { unique: true, partialFilterExpression: { gstin: { $type: 'string', $gt: '' } } });
vendorSchema.index({ legalName: 1 });

export type VendorDoc = InferSchemaType<typeof vendorSchema> & { _id: Id };
export const Vendor = modelFor('Vendor', vendorSchema);
