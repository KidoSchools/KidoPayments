import type { Paise } from '@/lib/money';
import type { BillStatus, Decision } from './types';

/** Approval rules set by the admin. */
export interface ApprovalRules {
  /** Bills above this total need Level 2 (paise). */
  l2Limit: Paise;
  /** Send to Level 2 when a bill takes an email approval or PO over its amount. */
  l2WhenOverEnvelope: boolean;
  /** Always highlight values the Requester changed from what was read. */
  highlightEdits: boolean;
  /** Also send to Level 2 when the Requester changed the bill total. */
  l2WhenTotalEdited: boolean;
  /** Block a bill when the same vendor and invoice number were already submitted. */
  blockDuplicates: boolean;
}

export const DEFAULT_RULES: ApprovalRules = {
  l2Limit: 1_00_000_00,
  l2WhenOverEnvelope: true,
  highlightEdits: true,
  l2WhenTotalEdited: false,
  blockDuplicates: true,
};

export interface L2Input {
  total: Paise;
  totalEdited: boolean;
  /** How far over the linked email approval / PO this bill takes it (paise), 0 if within or none. */
  envelopeOverBy: Paise;
}

export type L2Reason = 'over_limit' | 'over_envelope' | 'total_edited';

export const L2_REASON_TEXT: Record<L2Reason, string> = {
  over_limit: 'above the Level 2 limit',
  over_envelope: 'over the email approval or PO',
  total_edited: 'the bill total was edited',
};

/** Works out whether a bill needs Level 2 approval, and why. */
export function level2Reasons(input: L2Input, rules: ApprovalRules): L2Reason[] {
  const reasons: L2Reason[] = [];
  if (input.total > rules.l2Limit) reasons.push('over_limit');
  if (rules.l2WhenOverEnvelope && input.envelopeOverBy > 0) reasons.push('over_envelope');
  if (rules.l2WhenTotalEdited && input.totalEdited) reasons.push('total_edited');
  return reasons;
}

/** Statuses the requester can still edit and submit. */
export function isEditable(status: BillStatus): boolean {
  return status === 'draft' || status === 'sent_back';
}

/** A requester can pull a bill back while it waits for its first approval. */
export function canWithdraw(status: BillStatus): boolean {
  return status === 'awaiting_l1';
}

export interface DecisionOutcome {
  next: BillStatus;
  /** A comment is required for this decision. */
  needsComment: boolean;
}

/**
 * The result of an approver's decision.
 * - Approve at L1 goes to L2 when needed (with a required note), else to Finance.
 * - Approve at L2 goes to Finance.
 * - Send back and Reject always need a comment.
 */
export function decide(status: BillStatus, decision: Decision, needsL2: boolean): DecisionOutcome {
  if (status !== 'awaiting_l1' && status !== 'awaiting_l2') {
    throw new WorkflowError(`A bill that is ${status.replace('_', ' ')} can’t be approved or sent back.`);
  }
  if (decision === 'send_back') return { next: 'sent_back', needsComment: true };
  if (decision === 'reject') return { next: 'rejected', needsComment: true };
  if (status === 'awaiting_l1' && needsL2) return { next: 'awaiting_l2', needsComment: true };
  return { next: 'awaiting_finance', needsComment: false };
}

export class WorkflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkflowError';
  }
}

/** The six progress steps shown on a bill. */
export const PROGRESS_STEPS = ['Submitted', 'Level 1 approval', 'Level 2 approval', 'Finance check', 'Scheduled', 'Paid'] as const;

/** Index of the step currently in progress (or past the end when paid). */
export function currentStepIndex(status: BillStatus): number {
  switch (status) {
    case 'draft':
    case 'sent_back':
      return 0;
    case 'awaiting_l1':
      return 1;
    case 'awaiting_l2':
      return 2;
    case 'awaiting_finance':
      return 3;
    case 'scheduled':
      return 5;
    case 'paid':
      return 6;
    case 'rejected':
      return -1;
  }
}
