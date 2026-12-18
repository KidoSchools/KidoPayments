import { Schema, type InferSchemaType } from 'mongoose';
import { BILL_STATUSES, COMPANIES, TDS_SECTIONS } from '@/domain/types';
import { modelFor, ObjectId, type Id } from './common';

export const ENVELOPE_MODES = ['none', 'email', 'po'] as const;
export const SPLIT_METHODS = ['single', 'equal', 'pct', 'amount'] as const;

const amountsSchema = new Schema(
  {
    base: { type: Number, default: null },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    total: { type: Number, default: null },
  },
  { _id: false },
);

const splitRowSchema = new Schema(
  {
    costCentreId: { type: ObjectId, ref: 'CostCentre', required: true },
    pct: { type: Number },
    amount: { type: Number },
  },
  { _id: false },
);

const historySchema = new Schema(
  {
    at: { type: Date, default: () => new Date() },
    byId: { type: ObjectId, ref: 'User' },
    byName: { type: String, default: '' },
    action: { type: String, required: true },
    from: { type: String },
    to: { type: String },
    comment: { type: String },
    reasons: { type: [String], default: undefined },
  },
  { _id: false },
);

const billSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    requesterId: { type: ObjectId, ref: 'User', required: true, index: true },
    status: { type: String, enum: BILL_STATUSES, default: 'draft', index: true },

    vendorId: { type: ObjectId, ref: 'Vendor', index: true },
    vendorName: { type: String, default: '' },
    gstin: { type: String, default: '', uppercase: true, trim: true },
    /** The company the invoice is billed to (Kid-O or Amelio), read from the bill or chosen at upload. */
    billedTo: { type: String, enum: COMPANIES },
    /** The Bill To GSTIN on the invoice; its state is the destination of supply. */
    billedToGstin: { type: String, default: '', uppercase: true, trim: true },
    /** Two-letter state code of the vendor's address on the bill: the source of supply. */
    vendorState: { type: String, default: '', uppercase: true, trim: true },
    invoiceNo: { type: String, default: '', trim: true },
    invoiceDate: { type: Date },
    billDueDate: { type: Date },
    amounts: { type: amountsSchema, default: () => ({}) },

    /** What the bill reader found: { field: { value, confidence } }. Kept to show edits. */
    read: { type: Schema.Types.Mixed, default: null },
    readAt: { type: Date },

    categoryId: { type: ObjectId, ref: 'CostCategory' },
    categorySuggestion: {
      categoryId: { type: ObjectId, ref: 'CostCategory' },
      confidence: { type: String },
      source: { type: String },
    },
    categoryChangedById: { type: ObjectId, ref: 'User' },
    categoryChangedByName: { type: String },

    split: {
      method: { type: String, enum: SPLIT_METHODS, default: 'single' },
      rows: { type: [splitRowSchema], default: [] },
    },

    envelope: {
      mode: { type: String, enum: ENVELOPE_MODES, default: 'none' },
      approvalId: { type: ObjectId, ref: 'Approval' },
    },
    overReason: { type: String, default: '' },
    notes: { type: String, default: '' },
    urgent: { type: Boolean, default: false },

    billFileId: { type: ObjectId, ref: 'FileObject' },
    otherFileIds: { type: [{ type: ObjectId, ref: 'FileObject' }], default: [] },

    l1ApproverId: { type: ObjectId, ref: 'User', index: true },
    l2ApproverId: { type: ObjectId, ref: 'User', index: true },
    needsL2: { type: Boolean, default: false },
    l2Reasons: { type: [String], default: [] },
    l1Note: { type: String, default: '' },

    submittedAt: { type: Date },
    dueDate: { type: Date },

    payment: {
      runDate: { type: Date },
      tdsSection: { type: String, enum: TDS_SECTIONS },
      tdsRate: { type: Number },
      tdsAmount: { type: Number },
      net: { type: Number },
      /** Who set the TDS: worked out from the vendor, or typed by Finance on this bill. */
      tdsBy: { type: String, enum: ['vendor', 'finance'] },
      utr: { type: String },
      /** Where the UTR came from: Zoho Books (the payment recorded there) or typed by Finance. */
      utrFrom: { type: String, enum: ['zoho', 'finance'] },
      paidAt: { type: Date },
      paidToAccount: { type: String },
      scheduledAt: { type: Date },
    },

    /** The bill in Zoho Books, once Finance has booked it there. */
    zoho: {
      company: { type: String, enum: COMPANIES },
      billId: { type: String },
      bookedAt: { type: Date },
      /** Zoho's total for the bill (after TDS), in paise, to compare with our net payable. */
      total: { type: Number },
    },

    history: { type: [historySchema], default: [] },
  },
  { timestamps: true },
);
billSchema.index({ vendorId: 1, invoiceNo: 1 });
billSchema.index({ 'envelope.approvalId': 1 });
billSchema.index({ status: 1, 'payment.runDate': 1 });
billSchema.index({ 'zoho.billId': 1 }, { sparse: true });

export type BillDoc = InferSchemaType<typeof billSchema> & { _id: Id; createdAt: Date; updatedAt: Date };
export const Bill = modelFor('Bill', billSchema);
