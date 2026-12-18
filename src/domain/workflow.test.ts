import { canWithdraw, currentStepIndex, decide, DEFAULT_RULES, isEditable, level2Reasons, WorkflowError } from './workflow';

describe('level2Reasons', () => {
  it('needs no Level 2 for a small bill within its approval', () => {
    expect(level2Reasons({ total: 4_000_200, totalEdited: false, envelopeOverBy: 0 }, DEFAULT_RULES)).toEqual([]);
  });

  it('needs Level 2 above the limit of 5 lakhs', () => {
    expect(DEFAULT_RULES.l2Limit).toBe(5_00_000_00);
    expect(level2Reasons({ total: 5_00_000_01, totalEdited: false, envelopeOverBy: 0 }, DEFAULT_RULES)).toEqual(['over_limit']);
    expect(level2Reasons({ total: 5_00_000_00, totalEdited: false, envelopeOverBy: 0 }, DEFAULT_RULES)).toEqual([]);
  });

  it('needs Level 2 when the bill takes an approval over its amount', () => {
    expect(level2Reasons({ total: 4_000_200, totalEdited: false, envelopeOverBy: 2_000_200 }, DEFAULT_RULES)).toEqual([
      'over_envelope',
    ]);
    expect(
      level2Reasons({ total: 4_000_200, totalEdited: false, envelopeOverBy: 1 }, { ...DEFAULT_RULES, l2WhenOverEnvelope: false }),
    ).toEqual([]);
  });

  it('adds Level 2 for an edited total only when that rule is on', () => {
    const input = { total: 100, totalEdited: true, envelopeOverBy: 0 };
    expect(level2Reasons(input, DEFAULT_RULES)).toEqual([]);
    expect(level2Reasons(input, { ...DEFAULT_RULES, l2WhenTotalEdited: true })).toEqual(['total_edited']);
  });
});

describe('decide', () => {
  it('sends an L1 approval to Level 2 with a required note when needed', () => {
    expect(decide('awaiting_l1', 'approve', true)).toEqual({ next: 'awaiting_l2', needsComment: true });
  });

  it('sends an L1 approval straight to Finance with no comment when L2 is not needed', () => {
    expect(decide('awaiting_l1', 'approve', false)).toEqual({ next: 'awaiting_finance', needsComment: false });
  });

  it('sends an L2 approval to Finance', () => {
    expect(decide('awaiting_l2', 'approve', true)).toEqual({ next: 'awaiting_finance', needsComment: false });
  });

  it('always needs a comment to send back or reject', () => {
    expect(decide('awaiting_l2', 'send_back', false)).toEqual({ next: 'sent_back', needsComment: true });
    expect(decide('awaiting_l1', 'reject', false)).toEqual({ next: 'rejected', needsComment: true });
  });

  it('refuses decisions on bills not waiting for approval', () => {
    expect(() => decide('paid', 'approve', false)).toThrow(WorkflowError);
    expect(() => decide('draft', 'reject', false)).toThrow(WorkflowError);
  });
});

describe('status rules', () => {
  it('allows editing only drafts and sent-back bills', () => {
    expect(isEditable('draft')).toBe(true);
    expect(isEditable('sent_back')).toBe(true);
    expect(isEditable('awaiting_l1')).toBe(false);
  });

  it('allows withdrawing only before the first approval', () => {
    expect(canWithdraw('awaiting_l1')).toBe(true);
    expect(canWithdraw('awaiting_l2')).toBe(false);
  });

  it('maps statuses to progress steps', () => {
    expect(currentStepIndex('awaiting_l1')).toBe(1);
    expect(currentStepIndex('awaiting_finance')).toBe(3);
    expect(currentStepIndex('paid')).toBe(6);
    expect(currentStepIndex('rejected')).toBe(-1);
  });
});
