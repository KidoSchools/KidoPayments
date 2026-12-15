import { Schema, type InferSchemaType } from 'mongoose';
import { modelFor, type Id } from './common';

export const CENTRE_TYPES = ['centre', 'region', 'head_office'] as const;
export const CATEGORY_TYPES = ['operating', 'capital'] as const;
export const MASTER_STATUSES = ['active', 'archived'] as const;

const costCentreSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    type: { type: String, enum: CENTRE_TYPES, default: 'centre' },
    status: { type: String, enum: MASTER_STATUSES, default: 'active', index: true },
  },
  { timestamps: true },
);

const costCategorySchema = new Schema(
  {
    code: { type: String, required: true, unique: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    zohoAccount: { type: String, trim: true, default: '' },
    /** Other names this category has in Zoho Books (another organisation's books, older names). */
    otherZohoNames: { type: [String], default: [] },
    /** What belongs here, in a line, e.g. "AC servicing, plumbing, painting". Helps the category suggestion. */
    description: { type: String, trim: true, default: '' },
    type: { type: String, enum: CATEGORY_TYPES, default: 'operating' },
    status: { type: String, enum: MASTER_STATUSES, default: 'active', index: true },
  },
  { timestamps: true },
);

export type CostCentreDoc = InferSchemaType<typeof costCentreSchema> & { _id: Id };
export type CostCategoryDoc = InferSchemaType<typeof costCategorySchema> & { _id: Id };
export const CostCentre = modelFor('CostCentre', costCentreSchema);
export const CostCategory = modelFor('CostCategory', costCategorySchema);
