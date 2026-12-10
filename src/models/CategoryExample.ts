import { Schema, type InferSchemaType } from 'mongoose';
import { modelFor, ObjectId, type Id } from './common';

/** Where an example came from: past bills imported from a spreadsheet, or a bill paid in the app. */
export const EXAMPLE_SOURCES = ['import', 'bill'] as const;

/**
 * One bill whose cost category is known to be right. The category suggestion learns from these:
 * imported past bills, plus every bill Finance pays (with any correction made along the way).
 */
const categoryExampleSchema = new Schema(
  {
    source: { type: String, enum: EXAMPLE_SOURCES, required: true, index: true },
    billId: { type: ObjectId, ref: 'Bill' },
    vendorId: { type: ObjectId, ref: 'Vendor', index: true },
    vendorName: { type: String, default: '' },
    /** Vendor name normalised for matching (see vendorNameKey). */
    vendorKey: { type: String, default: '', index: true },
    gstin: { type: String, default: '', uppercase: true, trim: true, index: true },
    /** What was bought. Rough for imported bills, read from the document for paid bills. */
    description: { type: String, default: '' },
    amount: { type: Number, default: null },
    date: { type: Date, required: true },
    categoryId: { type: ObjectId, ref: 'CostCategory', required: true, index: true },
    costCentreId: { type: ObjectId, ref: 'CostCentre' },
    /** For paid bills: what the app suggested, to measure accuracy. */
    suggestedCategoryId: { type: ObjectId, ref: 'CostCategory' },
    suggestedSource: { type: String },
  },
  { timestamps: true },
);
categoryExampleSchema.index({ billId: 1 }, { unique: true, partialFilterExpression: { billId: { $type: 'objectId' } } });
categoryExampleSchema.index({ description: 'text', vendorName: 'text' }, { weights: { description: 3, vendorName: 1 }, name: 'example_text' });

export type CategoryExampleDoc = InferSchemaType<typeof categoryExampleSchema> & { _id: Id; createdAt: Date };
export const CategoryExample = modelFor('CategoryExample', categoryExampleSchema);
