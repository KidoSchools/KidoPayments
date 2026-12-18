import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { Bill } from '@/models/Bill';
import { Vendor } from '@/models/Vendor';
import { addDays, todayIST } from '@/lib/dates';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeCentre, makeTeam, makeUser } from '../../tests/factories';
import { copyBill, decideBill, getBillDetail, reopenBill, saveDraft, submitBill, type BillInput } from './bills';
import type { Actor } from './context';
import { saveUpload } from './files';
import { setSender } from './notify';
import { bankUploadFile, financeEditBill, markPaid, paymentRunOverview } from './payments';
import { LocalStorage, setStorage } from './storage';
import { saveVendor, saveVendorDetails } from './vendors';

const PDF = Buffer.from('%PDF-1.4\n%x\n');

/**
 * Whole journeys through the services, as people use the app: a bill from a vendor nobody has
 * seen before, from upload to paid; and a rejected bill corrected and resubmitted.
 */
describe('bill journeys', () => {
  let dir: string;
  let team: Awaited<ReturnType<typeof makeTeam>>;
  let requester: Actor;
  let l1: Actor;
  let finance: Actor;
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    await startTestDb();
    dir = await mkdtemp(path.join(os.tmpdir(), 'kp-flow-'));
    setStorage(new LocalStorage(dir));
  });
  afterAll(async () => {
    setStorage(null);
    await rm(dir, { recursive: true, force: true });
    await stopTestDb();
  });
  beforeEach(async () => {
    await resetTestDb();
    setSender(async () => {});
    team = await makeTeam();
    requester = actorOf(team.requester);
    l1 = actorOf(team.l1);
    finance = actorOf(await makeUser(['finance']));
    Object.assign(process.env, { BANK_IFSC_PREFIX: 'UTIB', BANK_KIDO_ACCOUNT: '900000000000001', BANK_AMELIO_ACCOUNT: '900000000000002' });
  });
  afterEach(() => {
    setSender(null);
    process.env = { ...savedEnv };
  });

  async function newVendorBill(over: Partial<BillInput> = {}): Promise<BillInput> {
    const file = await saveUpload(requester, { name: 'bill.pdf', data: PDF }, 'bill');
    return {
      vendorName: 'Sample Traders Pvt Ltd',
      gstin: '33ABCDE1234F1Z5',
      invoiceNo: 'ST/77',
      billedTo: 'amelio',
      invoiceDate: '2026-12-01',
      amounts: { base: 10_000_00, cgst: 900_00, sgst: 900_00, igst: 0, total: 11_800_00 },
      categoryId: String(team.category._id),
      split: { method: 'single', rows: [{ costCentreId: String(team.centre._id) }] },
      billFileId: file.id,
      ...over,
    };
  }

  it('pays a bill from a new vendor: onboarding, approval, Finance fixes, verification, bank file, paid', async () => {
    // 1. The requester uploads and submits; the vendor is new, so they're sent to its form.
    const draft = await saveDraft(requester, await newVendorBill());
    const submitted = await submitBill(requester, String(draft._id));
    expect(submitted.status).toBe('awaiting_l1');
    expect(submitted.newVendorId).toBeTruthy();
    const vendorId = submitted.newVendorId!;
    expect(await Vendor.findById(vendorId).lean()).toMatchObject({ legalName: 'Sample Traders Pvt Ltd', status: 'to_verify', source: 'bill' });

    // 2. They fill in part of the form now (no bank details yet); the bill carries on.
    await saveVendorDetails(requester, vendorId, { legalName: 'Sample Traders Pvt Ltd', gstin: '33ABCDE1234F1Z5', businessType: 'pvt_ltd', city: 'Chennai' });
    let detail = await getBillDetail(requester, String(draft._id));
    expect(detail.vendor).toMatchObject({ canEditDetails: true, hold: null });

    // 3. Level 1 approves. No TDS yet; the bill is held for the vendor.
    const approved = await decideBill(l1, String(draft._id), { decision: 'approve' });
    expect(approved.status).toBe('awaiting_finance');
    expect(approved.payment?.tdsSection).toBeUndefined();
    let run = await paymentRunOverview(finance, approved.payment!.runDate);
    expect(run.inRun).toHaveLength(0);
    expect(run.notInRun.map((r) => r.notReady)).toEqual(['bank_missing']);
    detail = await getBillDetail(requester, String(draft._id));
    expect(detail.vendor?.hold).toBe('Vendor to verify · bank details not available');

    // 4. While it waits, Finance corrects the amounts, category and centre split.
    const centre2 = await makeCentre({ company: 'amelio' });
    await expect(financeEditBill(finance, String(draft._id), { invoiceNo: 'ST/77', invoiceDate: new Date('2026-12-01'), amounts: { base: 9_000_00, cgst: 0, sgst: 0, igst: 0, total: 11_800_00 }, categoryId: String(team.category._id), billedTo: 'amelio', split: { method: 'single', rows: [{ costCentreId: String(team.centre._id) }] }, reason: 'Typo' })).rejects.toThrow(/add up/);
    const edited = await financeEditBill(finance, String(draft._id), {
      invoiceNo: 'ST/77A',
      invoiceDate: new Date('2026-12-02'),
      amounts: { base: 9_000_00, cgst: 810_00, sgst: 810_00, igst: 0, total: 10_620_00 },
      categoryId: String(team.category._id),
      billedTo: 'amelio',
      split: { method: 'amount', rows: [{ costCentreId: String(team.centre._id), amount: 6_000_00 }, { costCentreId: String(centre2._id), amount: 4_620_00 }] },
      reason: 'Credit note for damaged items',
    });
    expect(edited.payment?.net).toBe(10_620_00);
    expect(edited.split?.rows.map((r: { amount?: number | null }) => r.amount)).toEqual([6_000_00, 4_620_00]);
    expect(edited.history.at(-1)).toMatchObject({ action: 'finance_edited', comment: 'Changed amounts, invoice, cost centres: Credit note for damaged items' });
    // The requester can't use Finance's edit.
    await expect(financeEditBill(requester, String(draft._id), { reason: 'x' } as never)).rejects.toThrow();

    // 5. Finance completes and verifies the vendor with its TDS: applied on the corrected base.
    const v = (await Vendor.findById(vendorId).lean())!;
    await saveVendor(
      finance,
      { ...JSON.parse(JSON.stringify(v)), documents: [], tdsRates: [{ categoryId: null, section: '194C', rate: 2 }], bank: { holder: 'Sample Traders', account: '50100012345678', ifsc: 'HDFC0000001' } },
      { id: vendorId, verify: true },
    );
    const ready = (await Bill.findById(draft._id).lean())!;
    expect(ready.payment).toMatchObject({ tdsSection: '194C', tdsRate: 2, tdsAmount: 180_00, net: 10_440_00 });
    run = await paymentRunOverview(finance, ready.payment!.runDate);
    expect(run.inRun.map((r) => [r.number, r.net])).toEqual([[ready.number, 10_440_00]]);
    expect(run.summary).toMatchObject({ bills: 1, tds: 180_00, net: 10_440_00 });

    // 6. Bank file, then paid with the UTR; edits are closed once it's in the bank file.
    const file = await bankUploadFile(finance, ready.payment!.runDate!, [String(draft._id)]);
    expect(file.length).toBeGreaterThan(0);
    await expect(financeEditBill(finance, String(draft._id), { invoiceNo: 'X', invoiceDate: new Date(), amounts: { base: 1, cgst: 0, sgst: 0, igst: 0, total: 1 }, categoryId: String(team.category._id), billedTo: 'amelio', split: { method: 'single', rows: [{ costCentreId: String(team.centre._id) }] }, reason: 'Too late' })).rejects.toThrow(/Only approved bills/);
    await markPaid(finance, { paidOn: addDays(todayIST(), 1), bills: [{ billId: String(draft._id), utr: 'UTIB000123456' }] });
    const paid = (await Bill.findById(draft._id).lean())!;
    expect(paid.status).toBe('paid');
    expect(paid.payment).toMatchObject({ utr: 'UTIB000123456', net: 10_440_00, paidToAccount: '5678' });
  });

  it('lets the requester open a rejected bill again and resubmit it, or copy it to a new bill', async () => {
    const draft = await saveDraft(requester, await newVendorBill());
    await submitBill(requester, String(draft._id));
    await decideBill(l1, String(draft._id), { decision: 'reject', comment: 'Wrong centre' });

    // Only the requester, and only a rejected bill.
    await expect(reopenBill(l1, String(draft._id))).rejects.toThrow(/not found/i);
    const copy = await copyBill(requester, String(draft._id));
    expect(copy).toMatchObject({ status: 'draft', invoiceNo: 'ST/77', vendorName: 'Sample Traders Pvt Ltd', billFileId: draft.billFileId });
    expect(copy.number).not.toBe(draft.number);
    expect(copy.history[0].comment).toBe(`Copied from ${draft.number}`);
    await expect(copyBill(requester, String(copy._id))).rejects.toThrow(/still a draft/);

    const reopened = await reopenBill(requester, String(draft._id));
    expect(reopened).toMatchObject({ status: 'draft', number: draft.number });
    expect(reopened.history.map((h: { action: string }) => h.action)).toEqual(['created', 'submitted', 'reject', 'reopened']);
    await expect(reopenBill(requester, String(draft._id))).rejects.toThrow(/Only a rejected bill/);

    // Corrected and resubmitted: back to Level 1, same number.
    const centre2 = await makeCentre();
    await saveDraft(requester, await newVendorBill({ split: { method: 'single', rows: [{ costCentreId: String(centre2._id) }] } }), String(draft._id));
    const again = await submitBill(requester, String(draft._id));
    expect(again).toMatchObject({ status: 'awaiting_l1', number: draft.number });
    const detail = await getBillDetail(requester, String(draft._id));
    expect(detail.can).toMatchObject({ reopen: false, copy: true });
  });

  it('records exactly what Finance changed, and keeps Finance’s own TDS rate on a new base', async () => {
    const draft = await saveDraft(requester, await newVendorBill());
    await submitBill(requester, String(draft._id));
    await decideBill(l1, String(draft._id), { decision: 'approve' });
    const { updatePayment } = await import('./payments');
    await updatePayment(finance, String(draft._id), { tdsSection: '194J', tdsRate: 10 });
    const edit = {
      invoiceNo: 'ST/77',
      invoiceDate: new Date('2026-12-01'),
      amounts: { base: 20_000_00, cgst: 1_800_00, sgst: 1_800_00, igst: 0, total: 23_600_00 },
      categoryId: String(team.category._id),
      billedTo: 'amelio' as const,
      split: { method: 'single' as const, rows: [{ costCentreId: String(team.centre._id) }] },
      reason: 'Second page of the invoice',
    };
    const b = await financeEditBill(finance, String(draft._id), edit);
    expect(b.history.at(-1)?.comment).toBe('Changed amounts: Second page of the invoice');
    expect(b.payment).toMatchObject({ tdsBy: 'finance', tdsRate: 10, tdsAmount: 2_000_00, net: 21_600_00 });
    // Nothing changed: no history entry.
    const same = await financeEditBill(finance, String(draft._id), edit);
    expect(same.history).toHaveLength(b.history.length);
  });
});
