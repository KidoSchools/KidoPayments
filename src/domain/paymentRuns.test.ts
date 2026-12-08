import { toISODate } from '@/lib/dates';
import { assignRun, DEFAULT_SCHEDULE, dueDateFor, upcomingRunDates } from './paymentRuns';

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (dates: Date[]) => dates.map(toISODate);

describe('upcomingRunDates', () => {
  it('lists weekly runs on the chosen days', () => {
    const dates = upcomingRunDates({ ...DEFAULT_SCHEDULE, mode: 'weekly', weekdays: ['Tue', 'Fri'] }, d('2026-11-09'), 10);
    expect(iso(dates)).toEqual(['2026-11-10', '2026-11-13', '2026-11-17']);
  });

  it('moves monthly runs on a weekend to the working day before', () => {
    // 20 Dec 2026 is a Sunday → Friday 18 Dec. Last day of Jan 2027 is a Sunday → Fri 29 Jan.
    const dates = upcomingRunDates({ ...DEFAULT_SCHEDULE, mode: 'monthly', monthDates: [20, 0] }, d('2026-12-01'), 62);
    expect(iso(dates)).toEqual(['2026-12-18', '2026-12-31', '2027-01-20', '2027-01-29']);
  });

  it('uses picked dates, adds extra runs and drops skipped ones', () => {
    const schedule = {
      ...DEFAULT_SCHEDULE,
      mode: 'dates' as const,
      dates: [d('2026-11-12'), d('2026-11-19'), d('2026-11-26'), d('2026-10-01')],
      extraDates: [d('2026-11-14')],
      skippedDates: [d('2026-11-19')],
    };
    expect(iso(upcomingRunDates(schedule, d('2026-11-10')))).toEqual(['2026-11-12', '2026-11-14', '2026-11-26']);
  });
});

describe('dueDateFor', () => {
  const base = { invoiceDate: d('2026-11-06'), vendorTermsDays: 14, defaultTermsDays: 30, submittedAt: d('2026-11-09') };

  it('uses the due date on the bill first', () => {
    expect(toISODate(dueDateFor({ ...base, billDueDate: d('2026-11-20') }))).toBe('2026-11-20');
  });

  it('falls back to the vendor’s terms, then the default', () => {
    expect(toISODate(dueDateFor({ ...base, billDueDate: null }))).toBe('2026-11-20');
    expect(toISODate(dueDateFor({ ...base, billDueDate: null, vendorTermsDays: null }))).toBe('2026-12-06');
    expect(toISODate(dueDateFor({ ...base, billDueDate: null, invoiceDate: null, vendorTermsDays: null }))).toBe(
      '2026-12-09',
    );
  });
});

describe('assignRun', () => {
  const runs = [d('2026-11-12'), d('2026-11-19'), d('2026-11-26')];
  const today = d('2026-11-10');

  it('puts a bill in the last run before it is due', () => {
    expect(toISODate(assignRun(runs, { dueDate: d('2026-11-24'), urgent: false, today })!)).toBe('2026-11-19');
    expect(toISODate(assignRun(runs, { dueDate: d('2026-11-19'), urgent: false, today })!)).toBe('2026-11-19');
  });

  it('puts urgent and overdue bills in the next run', () => {
    expect(toISODate(assignRun(runs, { dueDate: d('2026-11-30'), urgent: true, today })!)).toBe('2026-11-12');
    expect(toISODate(assignRun(runs, { dueDate: d('2026-11-01'), urgent: false, today })!)).toBe('2026-11-12');
  });

  it('uses the next run when no run falls before the due date', () => {
    expect(toISODate(assignRun(runs, { dueDate: d('2026-11-11'), urgent: false, today })!)).toBe('2026-11-12');
  });

  it('returns null without upcoming runs', () => {
    expect(assignRun([d('2026-11-01')], { dueDate: d('2026-11-20'), urgent: false, today })).toBeNull();
  });
});
