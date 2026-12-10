import { Bill } from '@/models/Bill';
import { CategoryExample } from '@/models/CategoryExample';
import { Vendor } from '@/models/Vendor';
import { addDays, todayIST } from '@/lib/dates';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeTeam, makeUser, makeVendor } from '../../tests/factories';
import type { Actor } from './context';
import { setSender } from './notify';
import { bankUploadFile, markPaid, matchBankConfirmation, paymentRunOverview, updatePayment } from './payments';

describe('payments service', () => {
  let finance: Actor;
  let team: Awaited<ReturnType<typeof makeTeam>>;
  let runDate: Date;
  let vendorId: unknown;

  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(async () => {
    await resetTestDb();
    setSender(async () => {});
    team = await makeTeam();
    finance = actorOf(team.admin);
    runDate = addDays(todayIST(), 3);
    vendorId = (await makeVendor({ bank: { holder: 'Sharma', account: '123456789012', ifsc: 'HDFC0001234' }, accountsEmail: 'acc@sharma.in' }))._id;
  });
  afterEach(() => setSender(null));

  async function approvedBill(number: string, over: Record<string, unknown> = {}) {
    return Bill.create({
      number,
      requesterId: team.requester._id,
      status: 'awaiting_finance',
      vendorId,
      vendorName: 'Sharma',
      invoiceNo: `INV-${number}`,
      amounts: { base: 33_900_00, cgst: 3_051_00, sgst: 3_051_00, igst: 0, total: 40_002_00 },
      split: { method: 'single', rows: [{ costCentreId: team.centre._id, pct: 100, amount: 40_002_00 }] },
      categoryId: team.category._id,
      dueDate: addDays(todayIST(), 10),
      payment: { runDate, tdsSection: '194C', tdsRate: 2, tdsAmount: 678_00, net: 39_324_00 },
      ...over,
    });
  }

  it('is for Finance only', async () => {
    await expect(paymentRunOverview(actorOf(await makeUser(['requester'])))).rejects.toThrow(/access/);
  });

  it('groups ready bills into the run and lists the rest', async () => {
    await approvedBill('KB-2026-0001');
    const unverified = await makeVendor({ status: 'to_verify' });
    await approvedBill('KB-2026-0002', { vendorId: unverified._id });
    await approvedBill('KB-2026-0003', { payment: { runDate: addDays(runDate, 7) } });
    const o = await paymentRunOverview(finance, runDate);
    expect(o.inRun.map((r) => r.number)).toEqual(['KB-2026-0001']);
    expect(o.summary).toMatchObject({ bills: 1, base: 33_900_00, gst: 6_102_00, tds: 678_00, net: 39_324_00 });
    const notIn = Object.fromEntries(o.notInRun.map((r) => [r.number, r.notReady]));
    expect(notIn).toEqual({ 'KB-2026-0002': 'vendor_not_verified', 'KB-2026-0003': null });
  });

  it('recalculates TDS and net when Finance changes the rate', async () => {
    const b = await approvedBill('KB-2026-0001');
    const u = await updatePayment(finance, String(b._id), { tdsSection: '194J', tdsRate: 10 });
    expect(u.payment).toMatchObject({ tdsSection: '194J', tdsRate: 10, tdsAmount: 3_390_00, net: 40_002_00 - 3_390_00 });
    const none = await updatePayment(finance, String(b._id), { tdsSection: 'none' });
    expect(none.payment).toMatchObject({ tdsRate: 0, tdsAmount: 0, net: 40_002_00 });
  });

  it('builds the bank file, schedules the bills, then marks them paid', async () => {
    const b = await approvedBill('KB-2026-0001');
    const csv = await bankUploadFile(finance, runDate, [String(b._id)]);
    expect(csv.split('\r\n')[0]).toBe('Payment Date,Beneficiary Name,Account Number,IFSC,Amount,Reference,Invoice No,Beneficiary Email');
    expect(csv).toContain("'123456789012");
    expect(csv).toContain('39324.00');
    expect((await Bill.findById(b._id))?.status).toBe('scheduled');

    const match = await matchBankConfirmation(finance, 'Reference,UTR,Status\nKB-2026-0001 Sharma,HDFCN52026110612345,Success\nKB-2026-9999,X1,Success\n');
    expect(match.matches).toEqual([{ billId: String(b._id), number: 'KB-2026-0001', utr: 'HDFCN52026110612345' }]);
    expect(match.unmatched).toEqual(['KB-2026-9999']);

    await markPaid(finance, { paidOn: '2026-11-10', bills: match.matches.map((m) => ({ billId: m.billId, utr: m.utr })) });
    const paid = await Bill.findById(b._id).lean();
    expect(paid?.status).toBe('paid');
    expect(paid?.payment?.utr).toBe('HDFCN52026110612345');
    expect(paid?.payment?.paidToAccount).toBe('9012');
    // The paid bill's final category is learned from.
    expect(await CategoryExample.findOne({ billId: b._id }).lean()).toMatchObject({ source: 'bill', categoryId: team.category._id, vendorKey: 'sharma' });
  });

  it('refuses bills whose vendor is not ready, and paying unscheduled bills', async () => {
    const b = await approvedBill('KB-2026-0001');
    await Vendor.updateOne({ _id: vendorId }, { status: 'to_verify' });
    await expect(bankUploadFile(finance, runDate, [String(b._id)])).rejects.toThrow(/verified/);
    await expect(markPaid(finance, { paidOn: '2026-11-10', bills: [{ billId: String(b._id), utr: 'UTR12345' }] })).rejects.toThrow(/scheduled/);
  });

  it('needs reference and UTR columns in the bank confirmation', async () => {
    await expect(matchBankConfirmation(finance, 'a,b\n1,2')).rejects.toThrow(/UTR/);
  });
});
