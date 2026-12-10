import { Bill } from '@/models/Bill';
import { CategoryExample } from '@/models/CategoryExample';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeCategory, makeCentre, makeTeam, makeUser } from '../../tests/factories';
import type { Actor } from './context';
import { normaliseBillReading, setGenerate, type BillReading } from './extraction';
import { checkAccuracy, importPastBills, learnFromEarlierPaidBills, learnFromPaidBill, learningOverview, suggestForBill } from './learning';

const reading = (over: Record<string, { value: string; confidence: string }> = {}): BillReading => normaliseBillReading(over);

describe('category learning', () => {
  let admin: Actor;
  let cats: Awaited<ReturnType<typeof makeCategory>>[];
  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(async () => {
    await resetTestDb();
    setGenerate(null);
    admin = actorOf(await makeUser(['admin']));
    cats = [
      await makeCategory({ code: 'HK', name: 'Housekeeping', description: 'Cleaning supplies, pest control' } as never),
      await makeCategory({ code: 'RM', name: 'Repairs and maintenance' }),
      await makeCategory({ code: 'FOOD', name: 'Food' }),
    ];
    await (await import('@/models/Masters')).CostCategory.updateOne({ code: 'RM' }, { zohoAccount: 'Repairs & Maintenance' });
  });
  afterEach(() => setGenerate(null));

  const examples = (rows: [vendor: string, category: string, date: string, description?: string, gstin?: string][]) =>
    'vendor_name,gstin,bill_date,amount,description,category\n' + rows.map(([v, c, d, desc = '', g = '']) => `${v},${g},${d},1000,${desc},${c}`).join('\n');

  describe('importing past bills', () => {
    it('checks the file without saving, then saves the good rows', async () => {
      await makeCentre({ code: 'KOR-01', name: 'Koramangala' });
      const csv =
        'Vendor Name,GSTIN,Bill Date,Amount,Description,Category,Cost Centre\n' +
        'Sri Sai Traders Pvt Ltd,29ABCDE1234F1Z5,15/04/2025,"12,500.00",Floor cleaner,Housekeeping,KOR-01\n' +
        'Sharma Electricals,,2025-05-02,₹3400,AC repair,Repairs & Maintenance,Koramangala\n' +
        'Kitchen Co,,01/06/2025,900,Milk,FOOD,\n' +
        ',,,,,HK,\n' +
        'Mystery,,32/13/2025,abc,,Stationery,Nowhere\n' +
        'Other,,,,,Stationery,\n';
      const check = await importPastBills(admin, csv, { save: false });
      expect(check).toMatchObject({ total: 6, ready: 3, errorCount: 3, vendors: 3, imported: null });
      expect(check.unmatchedCategories).toEqual([{ value: 'Stationery', count: 2 }]);
      expect(check.errors[0]).toEqual({ row: 5, message: 'Vendor name is empty.' });
      expect(check.errors[1].message).toMatch(/Stationery.*date.*amount.*cost centre/s);
      expect(await CategoryExample.countDocuments()).toBe(0);

      const saved = await importPastBills(admin, csv, { save: true });
      expect(saved.imported).toBe(3);
      const sai = await CategoryExample.findOne({ gstin: '29ABCDE1234F1Z5' }).lean();
      expect(sai).toMatchObject({ source: 'import', vendorKey: 'sri sai traders', amount: 12_500_00, description: 'Floor cleaner', categoryId: cats[0]._id });
      expect(sai?.costCentreId).toBeTruthy();
      expect(sai?.date.toISOString().slice(0, 10)).toBe('2025-04-15');
    });

    it('replaces the earlier import but keeps what was learned from paid bills', async () => {
      await importPastBills(admin, examples([['A', 'HK', '01/01/2025'], ['B', 'HK', '01/01/2025']]), { save: true });
      await CategoryExample.create({ source: 'bill', vendorName: 'C', date: new Date(), categoryId: cats[1]._id });
      await importPastBills(admin, examples([['D', 'RM', '01/01/2025']]), { save: true });
      expect(await CategoryExample.countDocuments({ source: 'import' })).toBe(1);
      expect(await CategoryExample.countDocuments({ source: 'bill' })).toBe(1);
    });

    it('is for admins, and needs vendor and category columns', async () => {
      await expect(importPastBills(actorOf(await makeUser(['finance'])), 'vendor_name,category\nA,HK', { save: false })).rejects.toThrow(/access/);
      await expect(importPastBills(admin, 'vendor,amount\nA,1', { save: false })).rejects.toThrow(/vendor_name.*category/);
    });
  });

  describe('suggesting', () => {
    it('trusts a vendor whose past bills are consistent, without asking the AI', async () => {
      await importPastBills(admin, examples([['Sri Sai Traders', 'HK', '01/01/2026'], ['Sri Sai Traders Pvt Ltd', 'HK', '01/02/2026'], ['SRI SAI TRADERS', 'HK', '01/03/2026']]), { save: true });
      const ai = vi.fn();
      setGenerate(ai);
      const s = await suggestForBill({ vendor: null, reading: reading({ vendorName: { value: 'M/s Sri Sai Traders Private Limited', confidence: 'high' } }), categories: cats });
      expect(s).toEqual({ categoryId: String(cats[0]._id), confidence: 'high', source: 'history' });
      expect(ai).not.toHaveBeenCalled();
    });

    it('asks the AI with the descriptions, vendor history and similar bills when history is mixed', async () => {
      await importPastBills(
        admin,
        examples([
          ['Sharma', 'RM', '01/01/2026', 'AC servicing'],
          ['Sharma', 'HK', '01/02/2026', 'Floor cleaner'],
          ['Other Vendor', 'RM', '01/03/2026', 'AC gas refill and servicing'],
        ]),
        { save: true },
      );
      let prompt = '';
      setGenerate(async (input) => {
        prompt = input.prompt;
        return JSON.stringify({ code: 'RM', confidence: 'medium' });
      });
      const s = await suggestForBill({
        vendor: null,
        reading: reading({ vendorName: { value: 'Sharma', confidence: 'high' }, items: { value: 'AC servicing for 4 units', confidence: 'high' } }),
        categories: cats,
      });
      // Sharma's history is split (slightly towards the more recent HK), so the AI's pick stays medium.
      expect(s).toEqual({ categoryId: String(cats[1]._id), confidence: 'medium', source: 'ai' });
      expect(prompt).toContain('HK: Housekeeping. Cleaning supplies, pest control');
      expect(prompt).toContain('AC servicing for 4 units');
      expect(prompt).toMatch(/RM × 1, HK × 1|HK × 1, RM × 1/);
      expect(prompt).toContain('Other Vendor: AC gas refill and servicing → RM');
    });

    it('suggests nothing for an unknown vendor when the AI is unsure', async () => {
      setGenerate(async () => JSON.stringify({ code: 'FOOD', confidence: 'low' }));
      expect(await suggestForBill({ vendor: null, reading: reading({ vendorName: { value: 'New Co', confidence: 'high' } }), categories: cats })).toBeNull();
    });
  });

  describe('learning from paid bills', () => {
    it('saves the final category once per bill, with what was suggested', async () => {
      const team = await makeTeam();
      const bill = await Bill.create({
        number: 'KB-2026-0001',
        requesterId: team.requester._id,
        status: 'paid',
        vendorName: 'Sharma Electricals Pvt Ltd',
        gstin: '29ABCDE1234F1Z5',
        categoryId: cats[1]._id,
        categorySuggestion: { categoryId: cats[0]._id, confidence: 'medium', source: 'ai' },
        read: { items: { value: 'Fan repair', confidence: 'high' } },
        amounts: { total: 5_000_00 },
        invoiceDate: new Date('2026-11-01'),
      });
      await learnFromPaidBill(bill.toObject());
      await learnFromPaidBill(bill.toObject());
      const all = await CategoryExample.find({}).lean();
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ source: 'bill', vendorKey: 'sharma electricals', description: 'Fan repair', categoryId: cats[1]._id, suggestedCategoryId: cats[0]._id });

      const o = await learningOverview(admin);
      expect(o).toMatchObject({ fromPaidBills: 1, paidNotLearned: 0, live: { suggested: 1, kept: 0 } });
    });

    it('learns from bills paid before learning was added', async () => {
      const team = await makeTeam();
      await Bill.create({ number: 'KB-2026-0002', requesterId: team.requester._id, status: 'paid', vendorName: 'X', categoryId: cats[2]._id });
      await Bill.create({ number: 'KB-2026-0003', requesterId: team.requester._id, status: 'scheduled', vendorName: 'Y', categoryId: cats[2]._id });
      expect((await learningOverview(admin)).paidNotLearned).toBe(1);
      expect(await learnFromEarlierPaidBills(admin)).toBe(1);
      expect(await learnFromEarlierPaidBills(admin)).toBe(0);
    });
  });

  describe('checking accuracy', () => {
    it('predicts the most recent 20% from the older bills', async () => {
      const rows: [string, string, string][] = [];
      // Vendor A: always HK. Vendor B: always RM. 8 older bills, then 2 recent ones to test.
      for (let m = 1; m <= 4; m++) rows.push(['Vendor A', 'HK', `01/0${m}/2025`], ['Vendor B', 'RM', `02/0${m}/2025`]);
      rows.push(['Vendor A', 'HK', '01/09/2025'], ['Vendor B', 'FOOD', '02/09/2025']);
      await importPastBills(admin, examples(rows), { save: true });
      const r = await checkAccuracy(admin);
      expect(r).toMatchObject({ tested: 2, suggested: 2, correct: 1, newVendors: 0, ai: null });
      expect(r.confusions).toEqual([{ actual: 'FOOD', predicted: 'RM', count: 1 }]);
      expect(r.byCategory.map((c) => c.code).sort()).toEqual(['FOOD', 'HK']);
    });

    it('tries the AI on bills history can’t settle, without seeing the held-back bills', async () => {
      const rows: [string, string, string, string][] = [];
      for (let i = 1; i <= 8; i++) rows.push([`Old ${i}`, 'HK', `0${i}/01/2025`, 'cleaning']);
      rows.push(['Brand New', 'RM', '01/09/2025', 'fan repair'], ['Another New', 'FOOD', '02/09/2025', 'milk']);
      await importPastBills(admin, examples(rows), { save: true });
      const prompts: string[] = [];
      setGenerate(async (input) => {
        prompts.push(input.prompt);
        return JSON.stringify({ code: input.prompt.includes('fan repair') ? 'RM' : 'HK', confidence: 'medium' });
      });
      const r = await checkAccuracy(admin, { aiSample: 10 });
      expect(r).toMatchObject({ tested: 2, suggested: 0, newVendors: 2, ai: { tried: 2, correct: 1 } });
      expect(prompts.join('\n')).not.toContain('→ FOOD');
    });
  });
});
