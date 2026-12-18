import { Schema, type InferSchemaType } from 'mongoose';
import { COMPANIES } from '@/domain/types';
import { modelFor, type Id } from './common';

export const CENTRE_TYPES = ['centre', 'region', 'head_office'] as const;
export const CATEGORY_TYPES = ['operating', 'capital'] as const;
export const MASTER_STATUSES = ['active', 'archived'] as const;

/** How cost centre names are compared: case, spacing and punctuation don't matter. */
export const centreKey = (name: string) => name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

/** Cost centres are identified by name; the code is only a label and may change. */
const costCentreSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    nameKey: { type: String, required: true, unique: true },
    code: { type: String, trim: true, uppercase: true, default: '' },
    /** The company the centre belongs to; bills for it are booked in that company's books. */
    company: { type: String, enum: COMPANIES },
    /** The reporting tag option this centre has in Zoho Books, when it differs from the name. Head offices are "Corporate". */
    zohoName: { type: String, trim: true, default: '' },
    type: { type: String, enum: CENTRE_TYPES, default: 'centre' },
    status: { type: String, enum: MASTER_STATUSES, default: 'active', index: true },
  },
  { timestamps: true },
);

costCentreSchema.pre('validate', function () {
  if (this.name) this.nameKey = centreKey(this.name);
});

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
