import { Schema, type InferSchemaType } from 'mongoose';
import { modelFor, ObjectId, type Id } from './common';

/** Uploaded file metadata. Bytes live in local disk (dev) or GCS. */
const fileSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    contentType: { type: String, required: true },
    size: { type: Number, required: true },
    uploadedBy: { type: ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

/** Monotonic counters for human-readable numbers such as KB-2026-0001. */
const counterSchema = new Schema({ _id: { type: String, required: true }, seq: { type: Number, default: 0 } });

const auditSchema = new Schema(
  {
    actorId: { type: ObjectId, ref: 'User' },
    actorName: { type: String, default: '' },
    entity: { type: String, required: true, index: true },
    entityId: { type: String, index: true },
    action: { type: String, required: true },
    summary: { type: String, required: true },
    changes: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
auditSchema.index({ createdAt: -1 });

const outboxSchema = new Schema(
  {
    to: { type: [String], required: true },
    subject: { type: String, required: true },
    text: { type: String, required: true },
    status: { type: String, enum: ['pending', 'sent', 'logged', 'failed'], default: 'pending' },
    error: { type: String },
    sentAt: { type: Date },
  },
  { timestamps: true },
);

export type FileDoc = InferSchemaType<typeof fileSchema> & { _id: Id };
export const FileObject = modelFor('FileObject', fileSchema);
export const Counter = modelFor('Counter', counterSchema);
export const AuditLog = modelFor('AuditLog', auditSchema);
export const EmailOutbox = modelFor('EmailOutbox', outboxSchema);
