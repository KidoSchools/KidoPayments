import { Schema, type InferSchemaType } from 'mongoose';
import { DEFAULT_RULES } from '@/domain/workflow';
import { DEFAULT_SCHEDULE, WEEKDAYS } from '@/domain/paymentRuns';
import { modelFor } from './common';

/** One settings document for the whole app (_id: 'app'). */
const settingsSchema = new Schema(
  {
    _id: { type: String, default: 'app' },
    rules: {
      l2Limit: { type: Number, default: DEFAULT_RULES.l2Limit },
      l2WhenOverEnvelope: { type: Boolean, default: DEFAULT_RULES.l2WhenOverEnvelope },
      highlightEdits: { type: Boolean, default: DEFAULT_RULES.highlightEdits },
      l2WhenTotalEdited: { type: Boolean, default: DEFAULT_RULES.l2WhenTotalEdited },
      blockDuplicates: { type: Boolean, default: DEFAULT_RULES.blockDuplicates },
    },
    schedule: {
      mode: { type: String, enum: ['weekly', 'monthly', 'dates'], default: DEFAULT_SCHEDULE.mode },
      weekdays: { type: [{ type: String, enum: WEEKDAYS }], default: DEFAULT_SCHEDULE.weekdays },
      monthDates: { type: [Number], default: DEFAULT_SCHEDULE.monthDates },
      dates: { type: [Date], default: [] },
      extraDates: { type: [Date], default: [] },
      skippedDates: { type: [Date], default: [] },
    },
    /** Days before a run when bills stop being added to it. */
    cutOffDays: { type: Number, default: 1, min: 0, max: 14 },
    defaultTermsDays: { type: Number, default: 30, min: 0, max: 365 },
  },
  { timestamps: true },
);

export type SettingsDoc = InferSchemaType<typeof settingsSchema>;
export const Settings = modelFor('Settings', settingsSchema);
