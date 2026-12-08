import { Schema, type InferSchemaType } from 'mongoose';
import { modelFor, ObjectId, type Id } from './common';

/**
 * An earlier approval a bill can be charged against: an approval given by
 * email, or a purchase order. Several bills can draw on one approval.
 */
const approvalSchema = new Schema(
  {
    kind: { type: String, enum: ['email', 'po'], required: true },
    /** Our reference, e.g. EA-2026-0007 or the PO number. */
    ref: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, min: 1 },
    approvedBy: { type: String, default: '' },
    approvedOn: { type: Date },
    purpose: { type: String, default: '' },
    vendorId: { type: ObjectId, ref: 'Vendor' },
    vendorName: { type: String, default: '' },
    fileIds: { type: [{ type: ObjectId, ref: 'FileObject' }], default: [] },
    createdBy: { type: ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
  },
  { timestamps: true },
);
approvalSchema.index({ kind: 1, ref: 1 }, { unique: true });

export type ApprovalDoc = InferSchemaType<typeof approvalSchema> & { _id: Id };
export const Approval = modelFor('Approval', approvalSchema);
