import { normaliseBillReading, readApproval, readBill, setGenerate } from './extraction';

const PDF = { contentType: 'application/pdf', data: Buffer.from('%PDF-1.4') };

describe('bill reading', () => {
  afterEach(() => setGenerate(null));

  it('normalises amounts, dates and GSTIN, and lowers confidence for unreadable values', () => {
    const r = normaliseBillReading({
      vendorName: { value: ' Sharma Electricals ', confidence: 'high' },
      gstin: { value: '29 abcde1234f1z5', confidence: 'medium' },
      invoiceNo: { value: 'SE/2026/114', confidence: 'high' },
      invoiceDate: { value: '06/11/2026', confidence: 'high' },
      base: { value: '₹33,9OO.00', confidence: 'medium' },
      cgst: { value: '3051', confidence: 'high' },
      total: { value: 'unclear', confidence: 'high' },
      category: { value: 'Repairs', confidence: 'weird' },
    });
    expect(r.vendorName.value).toBe('Sharma Electricals');
    expect(r.gstin.value).toBe('29ABCDE1234F1Z5');
    expect(r.invoiceDate.value).toBe('2026-11-06');
    expect(r.base).toEqual({ value: 3_390_000, confidence: 'medium' });
    expect(r.cgst.value).toBe(305_100);
    expect(r.total).toEqual({ value: null, confidence: 'low' });
    expect(r.igst).toEqual({ value: null, confidence: 'low' });
    expect(r.category.confidence).toBe('low');
  });

  it('survives garbage from the model', () => {
    expect(normaliseBillReading('nope').total.value).toBeNull();
    expect(normaliseBillReading({ total: 'x' }).total.value).toBeNull();
  });

  it('says reading is not set up when there is no Gemini config', async () => {
    await expect(readBill(PDF, [])).rejects.toMatchObject({ status: 503 });
  });

  it('calls the model with the file and category names', async () => {
    const gen = vi.fn(async () => '```json\n{"total":{"value":"40002","confidence":"high"}}\n```');
    setGenerate(gen);
    const r = await readBill(PDF, ['Repairs', 'Rent']);
    expect(r.total.value).toBe(4_000_200);
    const call = (gen.mock.calls[0] as unknown[])[0] as { prompt: string; mimeType: string };
    expect(call.prompt).toContain('Repairs, Rent');
    expect(call.mimeType).toBe('application/pdf');
  });

  it('turns model failures into a friendly message', async () => {
    setGenerate(async () => {
      throw new Error('quota');
    });
    await expect(readBill(PDF, [])).rejects.toThrow(/couldn’t read/);
  });
});

describe('approval reading', () => {
  afterEach(() => setGenerate(null));
  const eml = Buffer.from(
    'From: "Priya Menon" <priya@kidoschools.in>\r\nTo: a@kidoschools.in\r\nSubject: Approved: AC servicing for all centres\r\nDate: Tue, 03 Nov 2026 10:00:00 +0530\r\nContent-Type: text/plain\r\n\r\nApproved up to Rs 1,50,000.\r\n',
  );

  it('fills sender, date and subject from an email without the model', async () => {
    const r = await readApproval({ contentType: 'message/rfc822', data: eml });
    expect(r.kind).toBe('email');
    expect(r.approvedBy.value).toBe('Priya Menon');
    expect(r.approvedOn.value).toBe('2026-11-03');
    expect(r.purpose.value).toBe('Approved: AC servicing for all centres');
    expect(r.amount.value).toBeNull();
  });

  it('uses the model for amounts when available', async () => {
    setGenerate(async ({ text }) => {
      expect(text).toContain('1,50,000');
      return JSON.stringify({ kind: { value: 'email', confidence: 'high' }, amount: { value: '150000', confidence: 'high' }, purpose: { value: 'AC servicing', confidence: 'high' } });
    });
    const r = await readApproval({ contentType: 'message/rfc822', data: eml });
    expect(r.amount.value).toBe(15_000_000);
    expect(r.purpose.value).toBe('AC servicing');
    expect(r.approvedBy.value).toBe('Priya Menon');
  });
});
