import { allocateSplit, checkTotal, netPayable, pickVendorTds, suggestedTdsRate, tdsAmount } from './billMath';

const sunrise = { base: 3_390_000, cgst: 305_100, sgst: 305_100, igst: 0, total: 4_000_200 };

describe('checkTotal', () => {
  it('matches when base + GST equals the total', () => {
    expect(checkTotal(sunrise)).toMatchObject({ parts: 4_000_200, matches: true, difference: 0 });
  });

  it('reports how far off a misread amount is', () => {
    const misread = { ...sunrise, sgst: 301_500 }; // read as 3,015.00
    const check = checkTotal(misread);
    expect(check.matches).toBe(false);
    expect(check.difference).toBe(3_600);
  });

  it('tolerates rounding of under half a rupee', () => {
    expect(checkTotal({ ...sunrise, total: 4_000_240 }).matches).toBe(true);
  });
});

describe('allocateSplit', () => {
  it('splits equally and puts the remainder on the last row', () => {
    const r = allocateSplit(4_000_200, 'equal', [{ costCentreId: 'a' }, { costCentreId: 'b' }, { costCentreId: 'c' }]);
    expect(r.rows.map((x) => x.amount)).toEqual([1_333_400, 1_333_400, 1_333_400]);
    expect(r.allocated).toBe(4_000_200);
    expect(r.ok).toBe(true);
  });

  it('splits by percentage', () => {
    const r = allocateSplit(4_000_200, 'pct', [
      { costCentreId: 'a', pct: 50 },
      { costCentreId: 'b', pct: 30 },
      { costCentreId: 'c', pct: 20 },
    ]);
    expect(r.rows.map((x) => x.amount)).toEqual([2_000_100, 1_200_060, 800_040]);
    expect(r.ok).toBe(true);
    expect(r.left).toBe(0);
  });

  it('flags percentages that do not add up to 100', () => {
    const r = allocateSplit(4_000_200, 'pct', [
      { costCentreId: 'a', pct: 50 },
      { costCentreId: 'b', pct: 30 },
    ]);
    expect(r.ok).toBe(false);
    expect(r.pctTotal).toBe(80);
    expect(r.left).toBe(800_040);
  });

  it('splits by amount and reports what is left', () => {
    const r = allocateSplit(4_000_200, 'amount', [
      { costCentreId: 'a', amount: 2_000_000 },
      { costCentreId: 'b', amount: 1_000_000 },
    ]);
    expect(r.ok).toBe(false);
    expect(r.left).toBe(1_000_200);
    expect(r.rows[0].pct).toBe(50);
  });

  it('rejects the same cost centre twice', () => {
    const r = allocateSplit(1000, 'equal', [{ costCentreId: 'a' }, { costCentreId: 'a' }]);
    expect(r.ok).toBe(false);
  });

  it('handles no rows', () => {
    expect(allocateSplit(1000, 'equal', [])).toMatchObject({ ok: false, allocated: 0, left: 1000 });
  });
});

describe('TDS and net payable', () => {
  it('deducts TDS on the base amount', () => {
    expect(tdsAmount(3_390_000, 2)).toBe(67_800);
    expect(netPayable(sunrise, 67_800)).toBe(3_932_400);
  });

  it('treats zero or invalid rates as no TDS', () => {
    expect(tdsAmount(3_390_000, 0)).toBe(0);
    expect(tdsAmount(3_390_000, Number.NaN)).toBe(0);
  });

  it('suggests the usual rate for a section and business type', () => {
    expect(suggestedTdsRate('194C', 'individual')).toBe(1);
    expect(suggestedTdsRate('194C', 'company')).toBe(2);
    expect(suggestedTdsRate('194I', 'company')).toBe(10);
    expect(suggestedTdsRate('194Q', 'firm')).toBe(0.1);
    expect(suggestedTdsRate('none', 'firm')).toBe(0);
  });

  it('picks the category rate, else the default row', () => {
    const rates = [
      { categoryId: null, section: '194C' as const, rate: 1 },
      { categoryId: 'food', section: 'none' as const, rate: 0 },
    ];
    expect(pickVendorTds(rates, 'food')).toEqual({ section: 'none', rate: 0 });
    expect(pickVendorTds(rates, 'events')).toEqual({ section: '194C', rate: 1 });
    expect(pickVendorTds([], 'events')).toEqual({ section: 'none', rate: 0 });
  });

  it('applies a valid lower-deduction certificate', () => {
    const rates = [{ categoryId: null, section: '194C' as const, rate: 2 }];
    const on = new Date(Date.UTC(2026, 10, 1));
    expect(pickVendorTds(rates, null, { rate: 0.5, validUntil: new Date(Date.UTC(2027, 2, 31)) }, on).rate).toBe(0.5);
    expect(pickVendorTds(rates, null, { rate: 0.5, validUntil: new Date(Date.UTC(2026, 0, 1)) }, on).rate).toBe(2);
  });
});
