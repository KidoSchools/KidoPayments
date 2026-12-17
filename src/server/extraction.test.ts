import { classifyCategory, modelProblem, normaliseBillReading, readApproval, readBill, setGenerate } from './extraction';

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
    expect(normaliseBillReading('nope').billedTo).toEqual({ value: null, confidence: 'low' });
    expect(normaliseBillReading({ total: 'x' }).total.value).toBeNull();
  });

  it('reads Billed To, its GSTIN and the supply states', () => {
    const r = normaliseBillReading({
      gstin: { value: '29ABCDE1234F1Z5', confidence: 'high' },
      vendorState: { value: 'Tamilnadu', confidence: 'high' },
      billedToName: { value: 'AMELIO EARLY EDUCATION PRIVATE LIMITED', confidence: 'high' },
      billedToGstin: { value: '33 aaaca1234m1z5', confidence: 'medium' },
      billedToState: { value: 'Tamil Nadu (33)', confidence: 'high' },
    });
    expect(r.vendorState).toEqual({ value: 'TN', confidence: 'high' });
    expect(r.billedTo).toEqual({ value: 'amelio', confidence: 'high' });
    expect(r.billedToGstin).toEqual({ value: '33AAACA1234M1Z5', confidence: 'medium' });
    expect(r.billedToState.value).toBe('TN');
    // No vendor address state: fall back to the state its GSTIN is registered in.
    expect(normaliseBillReading({ gstin: { value: '29ABCDE1234F1Z5', confidence: 'high' } }).vendorState).toEqual({ value: 'KA', confidence: 'medium' });
    // A Bill To that is neither company is left for the person to pick.
    expect(normaliseBillReading({ billedToName: { value: 'Acme Ltd', confidence: 'high' } }).billedTo.value).toBeNull();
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

  it('turns model failures into a friendly message, logged as plain text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    setGenerate(async () => {
      throw new Error('socket hang up');
    });
    await expect(readBill(PDF, [])).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/couldn’t read/) });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Bill reading failed: socket hang up'));
    expect(typeof log.mock.calls[0][0]).toBe('string');
    log.mockRestore();
  });

  it('says plainly when Google refuses for a setup reason', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fail = (status: number, message: string) =>
      setGenerate(async () => {
        throw Object.assign(new Error(message), { status });
      });
    fail(403, '{"error":{"code":403,"message":"The Gemini API free tier is not available for this project. To use the Gemini API, please set up billing"}}');
    await expect(readBill(PDF, [])).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/needs billing set up/) });
    fail(400, 'API key not valid. Please pass a valid API key.');
    await expect(readBill(PDF, [])).rejects.toThrow(/API key isn’t valid/);
    fail(429, 'RESOURCE_EXHAUSTED');
    await expect(readBill(PDF, [])).rejects.toThrow(/usage limit/);
    log.mockRestore();
  });
});

describe('modelProblem', () => {
  it('ignores ordinary failures', () => {
    expect(modelProblem(new Error('timeout'))).toBeNull();
    expect(modelProblem(null)).toBeNull();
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

describe('category classification', () => {
  const input = {
    bill: { vendorName: 'Sharma', items: 'AC servicing', amount: 3_400_00 },
    categories: [
      { code: 'RM', name: 'Repairs', description: 'AC servicing, plumbing' },
      { code: 'HK', name: 'Housekeeping', description: '' },
    ],
    vendorHistory: [{ code: 'RM', count: 4 }],
    examples: [{ vendorName: 'Cool Air', description: 'AC gas refill', code: 'RM' }],
  };
  afterEach(() => setGenerate(null));

  it('sends the categories, the bill, the vendor history and similar bills, and reads the pick', async () => {
    let seen: { prompt: string; schema: object } | null = null;
    setGenerate(async (i) => {
      seen = i;
      return JSON.stringify({ code: 'rm', confidence: 'high' });
    });
    expect(await classifyCategory(input)).toEqual({ code: 'RM', confidence: 'high' });
    const { prompt, schema } = seen!;
    expect(prompt).toContain('- RM: Repairs. AC servicing, plumbing');
    expect(prompt).toContain('- HK: Housekeeping.');
    expect(prompt).toContain('₹3,400');
    expect(prompt).toContain('RM × 4');
    expect(prompt).toContain('- Cool Air: AC gas refill → RM');
    expect(JSON.stringify(schema)).toContain('"enum":["RM","HK"]');
  });

  it('returns null for an unknown code, a bad reply or a failed call', async () => {
    setGenerate(async () => JSON.stringify({ code: 'XX', confidence: 'high' }));
    expect(await classifyCategory(input)).toBeNull();
    setGenerate(async () => 'not json');
    expect(await classifyCategory(input)).toBeNull();
    setGenerate(async () => {
      throw Object.assign(new Error('quota'), { status: 429 });
    });
    expect(await classifyCategory(input)).toBeNull();
    expect(await classifyCategory({ ...input, categories: [] })).toBeNull();
  });
});
