import { canDecide, canViewBill, isActionNeeded, type Viewer } from './access';

const priya: Viewer = { id: 'priya', roles: ['requester'] };
const anil: Viewer = { id: 'anil', roles: ['requester', 'approver_l1'] };
const rahul: Viewer = { id: 'rahul', roles: ['requester', 'approver_l2'] };
const meera: Viewer = { id: 'meera', roles: ['requester', 'finance'] };
const admin: Viewer = { id: 'arpita', roles: ['requester', 'admin'] };

const bill = (status: Parameters<typeof canViewBill>[1]['status'], requesterId = 'priya') => ({
  requesterId,
  status,
  l1ApproverId: 'anil',
  l2ApproverId: 'rahul',
});

describe('canViewBill', () => {
  it('lets requesters see their own drafts but hides drafts from everyone else', () => {
    expect(canViewBill(priya, bill('draft'))).toBe(true);
    expect(canViewBill(anil, bill('draft'))).toBe(false);
    expect(canViewBill(meera, bill('draft'))).toBe(false);
  });

  it('lets assigned approvers and Finance see submitted bills', () => {
    expect(canViewBill(anil, bill('awaiting_l1'))).toBe(true);
    expect(canViewBill(rahul, bill('awaiting_l1'))).toBe(true);
    expect(canViewBill(meera, bill('awaiting_l1'))).toBe(true);
  });

  it('hides other people’s bills from requesters, unassigned approvers and admins', () => {
    expect(canViewBill(priya, bill('awaiting_l1', 'farah'))).toBe(false);
    expect(canViewBill({ id: 'sanjay', roles: ['approver_l1'] }, bill('awaiting_l1'))).toBe(false);
    expect(canViewBill(admin, bill('awaiting_l1'))).toBe(false);
  });
});

describe('canDecide', () => {
  it('allows only the approver whose turn it is', () => {
    expect(canDecide(anil, bill('awaiting_l1'))).toBe(true);
    expect(canDecide(rahul, bill('awaiting_l1'))).toBe(false);
    expect(canDecide(rahul, bill('awaiting_l2'))).toBe(true);
    expect(canDecide(anil, bill('awaiting_finance'))).toBe(false);
  });

  it('never lets someone approve their own bill', () => {
    expect(canDecide(anil, { ...bill('awaiting_l1', 'anil') })).toBe(false);
  });

  it('lets a first admin on a test setup approve their own bill, at their turn only', () => {
    const tester: Viewer = { id: 'anil', roles: ['requester', 'approver_l1', 'approver_l2'], selfApproval: true };
    const own = { ...bill('awaiting_l1', 'anil'), l2ApproverId: 'anil' };
    expect(canDecide(tester, own)).toBe(true);
    expect(canDecide(tester, { ...own, status: 'awaiting_l2' })).toBe(true);
    expect(canDecide(tester, { ...own, status: 'awaiting_finance' })).toBe(false);
    expect(canDecide({ ...tester, roles: ['requester'] }, own)).toBe(false);
  });

  it('needs the approver role as well as the assignment', () => {
    expect(canDecide({ id: 'anil', roles: ['requester'] }, bill('awaiting_l1'))).toBe(false);
  });
});

describe('isActionNeeded', () => {
  it('flags sent-back bills for the requester', () => {
    expect(isActionNeeded(priya, bill('sent_back'))).toBe(true);
    expect(isActionNeeded(priya, bill('awaiting_l1'))).toBe(false);
  });

  it('flags bills waiting for an approver’s decision', () => {
    expect(isActionNeeded(anil, bill('awaiting_l1'))).toBe(true);
    expect(isActionNeeded(rahul, bill('awaiting_l2'))).toBe(true);
  });

  it('flags approved, unscheduled bills for Finance', () => {
    expect(isActionNeeded(meera, bill('awaiting_finance'))).toBe(true);
    expect(isActionNeeded(meera, bill('scheduled'))).toBe(false);
  });
});
