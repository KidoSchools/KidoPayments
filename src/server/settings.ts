import { z } from 'zod';
import type { RunSchedule } from '@/domain/paymentRuns';
import { WEEKDAYS } from '@/domain/paymentRuns';
import type { ApprovalRules } from '@/domain/workflow';
import { canManageMasters } from '@/domain/access';
import { forbidden } from '@/lib/errors';
import { Settings } from '@/models/Settings';
import { audit } from './audit';
import type { Actor } from './context';

export interface AppSettings {
  rules: ApprovalRules;
  schedule: RunSchedule;
  cutOffDays: number;
  defaultTermsDays: number;
}

export async function getSettings(): Promise<AppSettings> {
  const doc = await Settings.findOneAndUpdate({ _id: 'app' }, { $setOnInsert: { _id: 'app' } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }).lean();
  const d = doc!;
  return {
    rules: {
      l2Limit: d.rules!.l2Limit!,
      l2WhenOverEnvelope: d.rules!.l2WhenOverEnvelope!,
      highlightEdits: d.rules!.highlightEdits!,
      l2WhenTotalEdited: d.rules!.l2WhenTotalEdited!,
      blockDuplicates: d.rules!.blockDuplicates!,
    },
    schedule: {
      mode: d.schedule!.mode as RunSchedule['mode'],
      weekdays: (d.schedule!.weekdays ?? []) as RunSchedule['weekdays'],
      monthDates: d.schedule!.monthDates ?? [],
      dates: d.schedule!.dates ?? [],
      extraDates: d.schedule!.extraDates ?? [],
      skippedDates: d.schedule!.skippedDates ?? [],
    },
    cutOffDays: d.cutOffDays!,
    defaultTermsDays: d.defaultTermsDays!,
  };
}

export const rulesInput = z.object({
  l2Limit: z.number().int().min(0),
  l2WhenOverEnvelope: z.boolean(),
  highlightEdits: z.boolean(),
  l2WhenTotalEdited: z.boolean(),
  blockDuplicates: z.boolean(),
});

export async function updateRules(actor: Actor, input: z.infer<typeof rulesInput>): Promise<AppSettings> {
  if (!canManageMasters(actor)) throw forbidden();
  const rules = rulesInput.parse(input);
  await getSettings();
  await Settings.updateOne({ _id: 'app' }, { $set: { rules } });
  await audit(actor, 'settings', 'app', 'rules_updated', 'Changed the approval rules', rules);
  return getSettings();
}

const isoDate = z.coerce.date();
export const scheduleInput = z.object({
  mode: z.enum(['weekly', 'monthly', 'dates']),
  weekdays: z.array(z.enum(WEEKDAYS)).default([]),
  monthDates: z.array(z.number().int().min(0).max(31)).default([]),
  dates: z.array(isoDate).default([]),
  extraDates: z.array(isoDate).default([]),
  skippedDates: z.array(isoDate).default([]),
  cutOffDays: z.number().int().min(0).max(14),
  defaultTermsDays: z.number().int().min(0).max(365),
});

export async function updateSchedule(actor: Actor, input: z.input<typeof scheduleInput>): Promise<AppSettings> {
  if (!canManageMasters(actor)) throw forbidden();
  const { cutOffDays, defaultTermsDays, ...schedule } = scheduleInput.parse(input);
  if (schedule.mode === 'weekly' && schedule.weekdays.length === 0) throw new z.ZodError([{ code: 'custom', path: ['weekdays'], message: 'Pick at least one day.', input: schedule.weekdays }]);
  if (schedule.mode === 'monthly' && schedule.monthDates.length === 0) throw new z.ZodError([{ code: 'custom', path: ['monthDates'], message: 'Pick at least one date.', input: schedule.monthDates }]);
  await getSettings();
  await Settings.updateOne({ _id: 'app' }, { $set: { schedule, cutOffDays, defaultTermsDays } });
  await audit(actor, 'settings', 'app', 'schedule_updated', 'Changed the payment run schedule', { mode: schedule.mode });
  return getSettings();
}
