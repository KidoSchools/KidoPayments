import { Schema, type InferSchemaType } from 'mongoose';
import { TDS_SECTIONS } from '@/domain/types';
import { modelFor, ObjectId, type Id } from './common';

export const VENDOR_STATUSES = ['to_verify', 'verified', 'blocked'] as const;
export const ENTITY_TYPES = ['company', 'firm', 'individual'] as const;
export const VENDOR_DOC_KINDS = ['gst', 'pan', 'cheque', 'other'] as const;

const tdsRateSchema = new Schema(
  {
    categoryId: { type: ObjectId, ref: 'CostCategory', default: null },
    section: { type: String, enum: TDS_SECTIONS, required: true },
    rate: { type: Number, required: true, min: 0, max: 100 },
  },
  { _id: false },
);

/** The vendor in one company's Zoho Books, found by "Refresh vendors from Zoho". */
const zohoLinkSchema = new Schema({ contactId: { type: String, required: true }, name: { type: String, default: '' }, by: { type: String, enum: ['gstin', 'pan', 'name'] } }, { _id: false });

const docSchema = new Schema({ kind: { type: String, enum: VENDOR_DOC_KINDS }, fileId: { type: ObjectId, ref: 'FileObject' } }, { _id: false });

const vendorSchema = new Schema(
  {
    legalName: { type: String, required: true, trim: true },
    gstin: { type: String, trim: true, uppercase: true },
    pan: { type: String, trim: true, uppercase: true },
    entityType: { type: String, enum: ENTITY_TYPES, default: 'company' },
    address: { type: String, default: '' },
    contactName: { type: String, default: '' },
    phone: { type: String, default: '' },
    accountsEmail: { type: String, default: '', lowercase: true, trim: true },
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
    },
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
    },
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
