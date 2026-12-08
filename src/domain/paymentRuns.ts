import { addDays, startOfDay } from '@/lib/dates';

export type RunMode = 'weekly' | 'monthly' | 'dates';
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface RunSchedule {
  mode: RunMode;
  /** For weekly: days of the week the run happens on. */
  weekdays: Weekday[];
  /** For monthly: dates of the month (1–31); 0 means the last day. */
  monthDates: number[];
  /** For dates: specific run dates. */
  dates: Date[];
  /** Dates Finance added as extra runs. */
  extraDates: Date[];
  /** Dates Finance chose to skip. */
  skippedDates: Date[];
}

export const DEFAULT_SCHEDULE: RunSchedule = {
  mode: 'weekly',
  weekdays: ['Tue', 'Fri'],
  monthDates: [5, 20],
  dates: [],
  extraDates: [],
  skippedDates: [],
};

/** Monthly runs that land on a weekend move to the working day before. */
function previousWorkingDay(d: Date): Date {
  let day = startOfDay(d);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day = addDays(day, -1);
  return day;
}

/**
 * Lists run dates from `from` (inclusive) for `horizonDays` days, sorted and de-duplicated,
 * including Finance's extra runs and excluding skipped ones.
 */
export function upcomingRunDates(schedule: RunSchedule, from: Date, horizonDays = 120): Date[] {
  const start = startOfDay(from);
  const end = addDays(start, horizonDays);
  const out = new Map<number, Date>();
  const add = (d: Date) => {
    const day = startOfDay(d);
    if (day >= start && day <= end) out.set(day.getTime(), day);
  };

  if (schedule.mode === 'weekly') {
    const wanted = new Set(schedule.weekdays.map((w) => WEEKDAYS.indexOf(w)));
    for (let d = start; d <= end; d = addDays(d, 1)) if (wanted.has(d.getUTCDay())) add(d);
  } else if (schedule.mode === 'monthly') {
    for (let m = 0; m <= Math.ceil(horizonDays / 28) + 1; m++) {
      const y = start.getUTCFullYear();
      const month = start.getUTCMonth() + m;
      const lastDay = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
      for (const md of schedule.monthDates) {
        const dayOfMonth = md === 0 ? lastDay : Math.min(md, lastDay);
        add(previousWorkingDay(new Date(Date.UTC(y, month, dayOfMonth))));
      }
    }
  } else {
    schedule.dates.forEach(add);
  }
  schedule.extraDates.forEach(add);
  const skipped = new Set(schedule.skippedDates.map((d) => startOfDay(d).getTime()));
  return [...out.values()].filter((d) => !skipped.has(d.getTime())).sort((a, b) => a.getTime() - b.getTime());
}

/**
 * Due date: read from the bill, else invoice date + vendor's payment terms,
 * else invoice date + the default terms.
 */
export function dueDateFor(input: {
  billDueDate: Date | null;
  invoiceDate: Date | null;
  vendorTermsDays: number | null;
  defaultTermsDays: number;
  submittedAt: Date;
}): Date {
  if (input.billDueDate) return startOfDay(input.billDueDate);
  const from = input.invoiceDate ?? input.submittedAt;
  return addDays(from, input.vendorTermsDays ?? input.defaultTermsDays);
}

/**
 * Picks the payment run for an approved bill:
 * - Overdue or urgent bills go into the next run.
 * - Otherwise the last run on or before the due date.
 * - If no run falls before the due date, the next run.
 * Returns null when there are no upcoming runs.
 */
export function assignRun(runDates: Date[], input: { dueDate: Date; urgent: boolean; today: Date }): Date | null {
  const today = startOfDay(input.today);
  const future = runDates.filter((d) => startOfDay(d) >= today);
  if (future.length === 0) return null;
  const next = future[0];
  const due = startOfDay(input.dueDate);
  if (input.urgent || due < today) return next;
  const beforeDue = future.filter((d) => d <= due);
  return beforeDue.length > 0 ? beforeDue[beforeDue.length - 1] : next;
}
