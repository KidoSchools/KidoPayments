/**
 * Money helpers. All amounts are stored and calculated as whole paise (integers)
 * so that rupee arithmetic never suffers from floating-point drift.
 */

export type Paise = number;

/** Parses user or extracted input ("₹33,900.00", "3,O51", 1234.5) into paise. Returns null if unreadable. */
export function toPaise(input: string | number | null | undefined): Paise | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') {
    return Number.isFinite(input) ? Math.round(input * 100) : null;
  }
  // OCR often confuses the letter O with zero in amounts.
  const cleaned = input.replace(/[Oo]/g, '0').replace(/[^0-9.\-]/g, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  const value = Number.parseFloat(cleaned);
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}

/** Converts paise to a rupee number with two decimals (for inputs and exports). */
export function toRupees(paise: Paise): number {
  return Math.round(paise) / 100;
}

const inr2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** Formats paise in Indian grouping, e.g. 4000200 → "40,002.00". */
export function formatAmount(paise: Paise, opts: { decimals?: boolean } = {}): string {
  const rupees = toRupees(paise);
  return opts.decimals === false ? inr0.format(Math.round(rupees)) : inr2.format(rupees);
}

/** Formats paise with the rupee sign, e.g. "₹40,002.00" or "−₹678.00". */
export function formatINR(paise: Paise, opts: { decimals?: boolean } = {}): string {
  const sign = paise < 0 ? '−' : '';
  return `${sign}₹${formatAmount(Math.abs(paise), opts)}`;
}

/** Sums a list of paise amounts, treating null/undefined as zero. */
export function sumPaise(values: Array<Paise | null | undefined>): Paise {
  return values.reduce<number>((total, v) => total + (v ?? 0), 0);
}
