import type { Paise } from '@/lib/money';
import type { BillStatus } from './types';

/** An email approval or purchase order that several bills can count against. */
export interface EnvelopeBill {
  id: string;
  status: BillStatus;
  total: Paise;
}

export interface EnvelopeUsage {
  limit: Paise;
  paid: Paise;
  /** Submitted, not yet paid (approval or payment pending). */
  pending: Paise;
  /** This bill, when it isn't already counted above. */
  thisBill: Paise;
  /** Used after this bill. */
  after: Paise;
  /** Left after this bill; negative when over. */
  left: Paise;
  overBy: Paise;
}

const COUNTED_PENDING: BillStatus[] = ['awaiting_l1', 'awaiting_l2', 'awaiting_finance', 'scheduled'];

/**
 * How much of an envelope is used. Drafts, sent-back and rejected bills don't count.
 * `currentBillId` is excluded from paid/pending and shown as `thisBill` instead.
 */
export function envelopeUsage(
  limit: Paise,
  bills: EnvelopeBill[],
  current?: { id?: string; total: Paise },
): EnvelopeUsage {
  let paid = 0;
  let pending = 0;
  for (const b of bills) {
    if (current?.id && b.id === current.id) continue;
    if (b.status === 'paid') paid += b.total;
    else if (COUNTED_PENDING.includes(b.status)) pending += b.total;
  }
  const thisBill = current?.total ?? 0;
  const after = paid + pending + thisBill;
  const left = limit - after;
  return { limit, paid, pending, thisBill, after, left, overBy: left < 0 ? -left : 0 };
}
