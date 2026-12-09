import type { Transporter } from 'nodemailer';
import { config } from '@/lib/config';
import { logError } from '@/lib/log';
import { formatINR } from '@/lib/money';
import { EmailOutbox } from '@/models/Support';
import { User } from '@/models/User';

export interface Email {
  to: string[];
  subject: string;
  text: string;
}

let transporter: Transporter | null = null;
let sendImpl: ((e: Email) => Promise<void>) | null = null;

/** For tests: replace the SMTP send. */
export function setSender(fn: ((e: Email) => Promise<void>) | null) {
  sendImpl = fn;
}

async function smtpSend(e: Email) {
  const c = config();
  if (!transporter) {
    const nodemailer = await import('nodemailer');
    transporter = nodemailer.createTransport({
      host: c.SMTP_HOST,
      port: c.SMTP_PORT,
      secure: c.SMTP_PORT === 465,
      auth: c.SMTP_USER ? { user: c.SMTP_USER, pass: c.SMTP_PASS } : undefined,
    });
  }
  await transporter.sendMail({ from: c.MAIL_FROM, to: e.to.join(', '), subject: e.subject, text: e.text });
}

/**
 * Queues an email in the outbox and sends it. Never throws: a failed email
 * must not undo the bill action that triggered it.
 */
export async function sendEmail(e: Email): Promise<void> {
  const to = [...new Set(e.to.filter(Boolean))];
  if (to.length === 0) return;
  try {
    const row = await EmailOutbox.create({ to, subject: e.subject, text: e.text });
    const send = sendImpl ?? (config().SMTP_HOST ? smtpSend : null);
    if (!send) {
      console.info(`[email not sent: SMTP not set up] to=${to.join(',')} subject="${e.subject}"`);
      await EmailOutbox.updateOne({ _id: row._id }, { status: 'logged' });
      return;
    }
    try {
      await send({ ...e, to });
      await EmailOutbox.updateOne({ _id: row._id }, { status: 'sent', sentAt: new Date() });
    } catch (err) {
      logError('Email failed', err);
      await EmailOutbox.updateOne({ _id: row._id }, { status: 'failed', error: String((err as Error).message ?? err) });
    }
  } catch (err) {
    logError('Could not queue email', err);
  }
}

export type BillEvent = 'submitted' | 'needs_l2' | 'sent_back' | 'rejected' | 'to_finance' | 'paid';

interface BillFacts {
  _id: unknown;
  number: string;
  vendorName?: string | null;
  amounts?: { total?: number | null } | null;
  requesterId: unknown;
  l1ApproverId?: unknown;
  l2ApproverId?: unknown;
  urgent?: boolean | null;
  payment?: { utr?: string | null } | null;
}

/** Emails the people who need to act on a bill, or who should know what happened to it. */
export async function notifyBill(event: BillEvent, bill: BillFacts, opts: { actorName: string; comment?: string }) {
  const link = `${config().APP_URL.replace(/\/$/, '')}/bills/${String(bill._id)}`;
  const amount = bill.amounts?.total != null ? formatINR(bill.amounts.total) : 'amount not set';
  const what = `${bill.number} · ${bill.vendorName || 'vendor not set'} · ${amount}${bill.urgent ? ' · Urgent' : ''}`;
  const emailOf = async (id: unknown) => (id ? ((await User.findById(id).select('email status').lean())?.email ?? '') : '');

  let to: string[] = [];
  let subject = '';
  let body = '';
  switch (event) {
    case 'submitted':
      to = [await emailOf(bill.l1ApproverId)];
      subject = `Bill waiting for your approval: ${bill.number}`;
      body = `${opts.actorName} submitted a bill for your approval.\n\n${what}\n\nReview it: ${link}`;
      break;
    case 'needs_l2':
      to = [await emailOf(bill.l2ApproverId)];
      subject = `Bill waiting for your Level 2 approval: ${bill.number}`;
      body = `${opts.actorName} approved this bill at Level 1 and sent it to you.\n\n${what}${opts.comment ? `\n\nNote: ${opts.comment}` : ''}\n\nReview it: ${link}`;
      break;
    case 'sent_back':
      to = [await emailOf(bill.requesterId)];
      subject = `Bill sent back to you: ${bill.number}`;
      body = `${opts.actorName} sent your bill back.\n\n${what}\n\nWhy: ${opts.comment ?? ''}\n\nFix and resubmit: ${link}`;
      break;
    case 'rejected':
      to = [await emailOf(bill.requesterId)];
      subject = `Bill rejected: ${bill.number}`;
      body = `${opts.actorName} rejected your bill.\n\n${what}\n\nWhy: ${opts.comment ?? ''}\n\n${link}`;
      break;
    case 'to_finance': {
      const finance = await User.find({ status: 'active', roles: 'finance' }).select('email').lean();
      to = finance.map((f) => f.email);
      subject = `Approved bill ready for payment: ${bill.number}`;
      body = `${opts.actorName} gave the final approval.\n\n${what}\n\nOpen the payment run: ${config().APP_URL.replace(/\/$/, '')}/payments`;
      break;
    }
    case 'paid':
      to = [await emailOf(bill.requesterId)];
      subject = `Bill paid: ${bill.number}`;
      body = `Your bill has been paid.\n\n${what}${bill.payment?.utr ? `\nUTR: ${bill.payment.utr}` : ''}\n\n${link}`;
      break;
  }
  await sendEmail({ to, subject, text: `${body}\n\n— Kido Payments` });
}
