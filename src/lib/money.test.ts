import { formatAmount, formatINR, sumPaise, toPaise, toRupees } from './money';

describe('toPaise', () => {
  it('parses formatted rupee strings', () => {
    expect(toPaise('₹33,900.00')).toBe(3_390_000);
    expect(toPaise('1,00,000')).toBe(10_000_000);
    expect(toPaise('0.5')).toBe(50);
  });

  it('treats the letter O as zero, as OCR often misreads it', () => {
    expect(toPaise('3,O51.00')).toBe(305_100);
  });

  it('parses numbers and rounds to the nearest paisa', () => {
    expect(toPaise(40002)).toBe(4_000_200);
    expect(toPaise(0.125)).toBe(13);
  });

  it('returns null for empty or unreadable input', () => {
    expect(toPaise('')).toBeNull();
    expect(toPaise('—')).toBeNull();
    expect(toPaise(null)).toBeNull();
    expect(toPaise(Number.NaN)).toBeNull();
  });
});

describe('formatting', () => {
  it('formats with Indian digit grouping', () => {
    expect(formatAmount(4_000_200)).toBe('40,002.00');
    expect(formatAmount(20_139_100)).toBe('2,01,391.00');
    expect(formatAmount(10_000_000, { decimals: false })).toBe('1,00,000');
  });

  it('adds the rupee sign and a minus for negatives', () => {
    expect(formatINR(67_800)).toBe('₹678.00');
    expect(formatINR(-2_000_200)).toBe('−₹20,002.00');
  });

  it('converts and sums', () => {
    expect(toRupees(4_000_250)).toBe(40002.5);
    expect(sumPaise([100, null, 250, undefined])).toBe(350);
  });
});
