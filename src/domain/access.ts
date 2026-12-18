import type { BillStatus, Role } from './types';

export interface Viewer {
  id: string;
  roles: Role[];
  /** A first admin on a test setup, allowed to approve their own bills. */
  selfApproval?: boolean;
}

export interface BillAccessFacts {
  requesterId: string;
  status: BillStatus;
  l1ApproverId: string | null;
  l2ApproverId: string | null;
}

export const hasRole = (v: Viewer, role: Role) => v.roles.includes(role);
export const isApprover = (v: Viewer) => hasRole(v, 'approver_l1') || hasRole(v, 'approver_l2');

/**
 * Who sees a bill:
 * - the requester always sees their own bills and drafts;
 * - nobody sees other people's drafts;
 * - approvers see submitted bills they approve (or approved) at L1 or L2;
 * - Finance sees submitted bills from every centre.
 */
export function canViewBill(v: Viewer, b: BillAccessFacts): boolean {
  if (b.requesterId === v.id) return true;
  if (b.status === 'draft') return false;
  if (hasRole(v, 'finance')) return true;
  if (isApprover(v) && (b.l1ApproverId === v.id || b.l2ApproverId === v.id)) return true;
  return false;
}

/** The approver whose turn it is may decide, but not on their own bill (except a first admin on a test setup). */
export function canDecide(v: Viewer, b: BillAccessFacts): boolean {
  if (b.requesterId === v.id && !v.selfApproval) return false;
  if (b.status === 'awaiting_l1') return b.l1ApproverId === v.id && hasRole(v, 'approver_l1');
  if (b.status === 'awaiting_l2') return b.l2ApproverId === v.id && hasRole(v, 'approver_l2');
  return false;
}

/** Bills highlighted at the top of All Bills: waiting on this person. */
export function isActionNeeded(v: Viewer, b: BillAccessFacts): boolean {
  if (b.requesterId === v.id && b.status === 'sent_back') return true;
  if (canDecide(v, b)) return true;
  if (hasRole(v, 'finance') && b.status === 'awaiting_finance') return true;
  return false;
}

export const canManageMasters = (v: Viewer) => hasRole(v, 'admin');
export const canVerifyVendors = (v: Viewer) => hasRole(v, 'admin') || hasRole(v, 'finance');
export const canRunPayments = (v: Viewer) => hasRole(v, 'finance');
export const canSubmitBills = (v: Viewer) => hasRole(v, 'requester');
