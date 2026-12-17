import type { Company } from './types';

/**
 * The Axis Bank bulk payment upload: one row per payment, no header row, eleven columns.
 *  1 Within bank (I) / other banks (N)   2 Amount (whole rupees)   3 Payment date
 *  4 Beneficiary name                    5 Beneficiary account     6 Detail of the payment
 *  7 Blank                               8 Sender account          9 Run date (DDMMYYYY) + serial
 * 10 Beneficiary IFSC                   11 Within bank (10) / other banks (11)
 */

export const PAYMENT_DETAIL_MAX = 100;

export interface BankPayment {
  company: Company;
  /** Net payable, in paise. */
  net: number;
  holder: string;
  account: string;
  ifsc: string;
  detail: string;
}

export interface BankFileSettings {
  /** First four letters of the paying bank's IFSC (UTIB for Axis). */
  ifscPrefix: string;
  accounts: Record<Company, string>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** "Corporate - Rent for Nov 26 - As per Agreement", at most 100 characters. */
export function paymentDetail(input: { centre: string; category: string; invoiceDate?: Date | null; note?: string | null; invoiceNo?: string | null }): string {
  const d = input.invoiceDate;
  const month = d ? `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}` : '';
  const what = [clean(input.category), month && `for ${month}`].filter(Boolean).join(' ');
  const note = clean(input.note).split(/[.\n]/)[0]?.trim() || (clean(input.invoiceNo) && `Inv ${clean(input.invoiceNo)}`);
  return [clean(input.centre), what, note]
    .filter(Boolean)
    .join(' - ')
    .slice(0, PAYMENT_DETAIL_MAX)
    .trim();
}

/** The centre as the bank narration shows it: head offices are "Corporate", split bills "Multiple". */
export function centreLabel(centres: { name: string; type?: string | null }[]): string {
  if (centres.length > 1) return 'Multiple';
  const c = centres[0];
  if (!c) return '';
  return c.type === 'head_office' ? 'Corporate' : c.name;
}

const ddmmyyyy = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCMonth() + 1).padStart(2, '0')}${d.getUTCFullYear()}`;

/** Rows for the bank upload sheet, in the order given. */
export function bankFileRows(runDate: Date, payments: BankPayment[], settings: BankFileSettings): (string | number | Date)[][] {
  const prefix = settings.ifscPrefix.trim().toUpperCase();
  return payments.map((p, i) => {
    const ifsc = p.ifsc.trim().toUpperCase();
    const sameBank = Boolean(prefix) && ifsc.startsWith(prefix);
    return [
      sameBank ? 'I' : 'N',
      Math.round(p.net / 100),
      runDate,
      clean(p.holder),
      p.account.replace(/\s+/g, ''),
      clean(p.detail).slice(0, PAYMENT_DETAIL_MAX),
      '',
      settings.accounts[p.company],
      `${ddmmyyyy(runDate)}${String(i + 1).padStart(2, '0')}`,
      ifsc,
      sameBank ? 10 : 11,
    ];
  });
}
