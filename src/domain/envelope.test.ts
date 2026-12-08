import { envelopeUsage } from './envelope';

const limit = 10_000_000; // ₹1,00,000

describe('envelopeUsage', () => {
  const bills = [
    { id: 'advance', status: 'paid' as const, total: 2_000_000 },
    { id: 'phase1', status: 'scheduled' as const, total: 6_000_000 },
    { id: 'draft', status: 'draft' as const, total: 999_999 },
    { id: 'rejected', status: 'rejected' as const, total: 999_999 },
  ];

  it('counts paid and pending bills but not drafts or rejected ones', () => {
    const u = envelopeUsage(limit, bills);
    expect(u).toMatchObject({ paid: 2_000_000, pending: 6_000_000, thisBill: 0, left: 2_000_000, overBy: 0 });
  });

  it('shows how far this bill takes it over', () => {
    const u = envelopeUsage(limit, bills, { total: 4_000_200 });
    expect(u.overBy).toBe(2_000_200);
    expect(u.left).toBe(-2_000_200);
  });

  it('does not double count the current bill once it is submitted', () => {
    const withThis = [...bills, { id: 'phase2', status: 'awaiting_l1' as const, total: 4_000_200 }];
    const u = envelopeUsage(limit, withThis, { id: 'phase2', total: 4_000_200 });
    expect(u.pending).toBe(6_000_000);
    expect(u.thisBill).toBe(4_000_200);
  });
});
