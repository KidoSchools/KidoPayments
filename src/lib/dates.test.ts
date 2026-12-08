import { addDays, formatDate, formatDateTime, formatShortDate, greetingFor, parseDate, toISODate, todayIST } from './dates';

describe('parseDate', () => {
  it('reads ISO, day-month-name and day-first numeric dates', () => {
    expect(toISODate(parseDate('2026-11-06'))).toBe('2026-11-06');
    expect(toISODate(parseDate('06 Nov 2026'))).toBe('2026-11-06');
    expect(toISODate(parseDate('6-November-2026'))).toBe('2026-11-06');
    expect(toISODate(parseDate('6/11/2026'))).toBe('2026-11-06');
  });

  it('rejects impossible or unreadable dates', () => {
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('soon')).toBeNull();
    expect(parseDate('')).toBeNull();
  });
});

describe('formatting', () => {
  const d = new Date(Date.UTC(2026, 10, 6));
  it('formats dates the way the design shows them', () => {
    expect(formatDate(d)).toBe('06 Nov 2026');
    expect(formatShortDate(d)).toBe('6 Nov');
    expect(formatDate(null)).toBe('—');
  });

  it('formats date-times in Indian time', () => {
    // 05:16 UTC is 10:46 IST
    expect(formatDateTime(new Date(Date.UTC(2026, 10, 9, 5, 16)))).toBe('9 Nov, 10:46 am');
    expect(formatDateTime(new Date(Date.UTC(2026, 10, 9, 11, 50)))).toBe('9 Nov, 5:20 pm');
  });
});

describe('day arithmetic', () => {
  it('rolls over months', () => {
    expect(toISODate(addDays(new Date(Date.UTC(2026, 10, 25)), 14))).toBe('2026-12-09');
  });

  it('uses the Indian calendar day for today', () => {
    // 20:00 UTC on 6 Nov is already 7 Nov in India.
    expect(toISODate(todayIST(new Date(Date.UTC(2026, 10, 6, 20, 0))))).toBe('2026-11-07');
  });

  it('greets by time of day in India', () => {
    expect(greetingFor(new Date(Date.UTC(2026, 10, 6, 3, 0)))).toBe('Good morning');
    expect(greetingFor(new Date(Date.UTC(2026, 10, 6, 9, 0)))).toBe('Good afternoon');
    expect(greetingFor(new Date(Date.UTC(2026, 10, 6, 14, 0)))).toBe('Good evening');
  });
});
