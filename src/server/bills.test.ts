import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { Bill } from '@/models/Bill';
import { CategoryExample } from '@/models/CategoryExample';
import { EmailOutbox } from '@/models/Support';
import { Vendor } from '@/models/Vendor';
import { CostCentre } from '@/models/Masters';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeCategory, makeCentre, makeTeam, makeUser, makeVendor } from '../../tests/factories';
import { createApproval } from './approvals';
import {
  approvalQueue,
  billCounts,
  checkBill,
  decideBill,
  deleteDraft,
  extractBill,
  getBillDetail,
  listBills,
  saveDraft,
  submitBill,
  withdrawBill,
  type BillInput,
} from './bills';
import type { Actor } from './context';
import { setGenerate } from './extraction';
import { saveUpload } from './files';
import { setSender } from './notify';
import { LocalStorage, setStorage } from './storage';
import { updateRules } from './settings';
import { DEFAULT_RULES } from '@/domain/workflow';
import type { BillDoc } from '@/models/Bill';

const PDF = Buffer.from('%PDF-1.4\n%bill\n');

describe('bills service', () => {
  let dir: string;
  let team: Awaited<ReturnType<typeof makeTeam>>;
  let requester: Actor;
  let l1: Actor;
  let l2: Actor;
  let finance: Actor;
  let vendorId: string;
  let sent: { to: string[]; subject: string }[];

  beforeAll(async () => {
    await startTestDb();
    dir = await mkdtemp(path.join(os.tmpdir(), 'kp-bills-'));
    setStorage(new LocalStorage(dir));
  });
  afterAll(async () => {
    setStorage(null);
    await rm(dir, { recursive: true, force: true });
    await stopTestDb();
  });
  beforeEach(async () => {
    await resetTestDb();
    team = await makeTeam();
    requester = actorOf(team.requester);
    l1 = actorOf(team.l1);
    l2 = actorOf(team.l2);
    finance = actorOf(team.admin);
    vendorId = String((await makeVendor({ gstin: '29ABCDE1234F1Z5', tdsRates: [{ categoryId: null, section: '194C', rate: 2 }], termsDays: 15 }))._id);
    sent = [];
    setSender(async (e) => {
      sent.push(e);
    });
  });
  afterEach(() => {
    setSender(null);
    setGenerate(null);
  });

  async function completeInput(over: Partial<BillInput> = {}): Promise<BillInput> {
    const file = await saveUpload(requester, { name: 'bill.pdf', data: PDF }, 'bill');
    return {
      vendorId,
      vendorName: 'Ignored on submit',
      invoiceNo: 'SE/114',
      billedTo: 'kido',
      invoiceDate: '2026-11-06',
      amounts: { base: 33_900_00, cgst: 3_051_00, sgst: 3_051_00, igst: 0, total: 40_002_00 },
      categoryId: String(team.category._id),
      split: { method: 'single', rows: [{ costCentreId: String(team.centre._id) }] },
      billFileId: file.id,
      ...over,
    };
  }

  async function submitted(over: Partial<BillInput> = {}) {
    const draft = await saveDraft(requester, await completeInput(over));
    return submitBill(requester, String(draft._id));
  }

  describe('drafts', () => {
    it('numbers bills and keeps drafts private', async () => {
      const d = await saveDraft(requester, {});
      expect(d.number).toMatch(/^KB-\d{4}-0001$/);
      expect(d.status).toBe('draft');
      await expect(getBillDetail(finance, String(d._id))).rejects.toThrow(/not found/i);
      await expect(getBillDetail(l1, String(d._id))).rejects.toThrow(/not found/i);
      expect((await getBillDetail(requester, String(d._id))).can.edit).toBe(true);
    });

    it('only requesters create bills, and only their own drafts can be changed', async () => {
      await expect(saveDraft(finance, {})).rejects.toThrow(/requesters/);
      const d = await saveDraft(requester, {});
      const other = actorOf(await makeUser(['requester']));
      await expect(saveDraft(other, {}, String(d._id))).rejects.toThrow(/not found/i);
    });

    it('refuses files someone else uploaded', async () => {
      const other = actorOf(await makeUser(['requester']));
      const theirs = await saveUpload(other, { name: 'x.pdf', data: PDF }, 'bill');
      await expect(saveDraft(requester, { billFileId: theirs.id })).rejects.toThrow(/uploaded/);
    });

    it('computes split rows', async () => {
      const c2 = await import('../../tests/factories').then((f) => f.makeCentre());
      const d = await saveDraft(requester, {
        amounts: { base: 100_00, total: 100_00 },
        split: { method: 'equal', rows: [{ costCentreId: String(team.centre._id) }, { costCentreId: String(c2._id) }] },
      });
      expect(d.split?.rows.map((r: { amount?: number }) => r.amount)).toEqual([50_00, 50_00]);
    });

    it('deletes drafts only', async () => {
      const d = await saveDraft(requester, {});
      await deleteDraft(requester, String(d._id));
      expect(await Bill.countDocuments()).toBe(0);
    });
  });

  describe('checks', () => {
    it('needs Billed To, and flags cost centres from the other company', async () => {
      const none = await saveDraft(requester, await completeInput({ billedTo: null }));
      expect((await checkBill(none as BillDoc)).blockers).toContain('Say whether the bill is billed to Kid-O or Amelio.');

      const amelioCentre = await makeCentre({ name: 'Siruseri', code: 'A-19', company: 'amelio' });
      await CostCentre.updateOne({ _id: team.centre._id }, { company: 'kido' });
      const split = await saveDraft(
        requester,
        await completeInput({
          billedTo: 'kido',
          billedToGstin: '33aaack1234m1z5',
          vendorState: 'Tamil Nadu',
          split: { method: 'pct', rows: [{ costCentreId: String(team.centre._id), pct: 60 }, { costCentreId: String(amelioCentre._id), pct: 40 }] },
        }),
      );
      expect(split).toMatchObject({ billedTo: 'kido', billedToGstin: '33AAACK1234M1Z5', vendorState: 'TN' });
      const c = await checkBill(split as BillDoc);
      // Flagged, not blocked: the Amelio part is booked to Kid-O's Corporate in Zoho.
      expect(c.billedTo).toEqual({ company: 'kido', outside: ['Siruseri'], stateWarning: null });
      expect(c.blockers).toEqual([]);

      await expect(saveDraft(requester, await completeInput({ billedToGstin: '33AAACK' }))).rejects.toThrow();
    });

    it('lists what is missing', async () => {
      const d = await saveDraft(requester, {});
      const c = await checkBill(d as BillDoc);
      expect(c.blockers).toEqual(expect.arrayContaining(['Upload the bill.', 'Add the vendor.', 'Pick a cost category.']));
    });

    it('catches a total that doesn’t add up', async () => {
      const d = await saveDraft(requester, await completeInput({ amounts: { base: 100_00, cgst: 0, sgst: 0, igst: 0, total: 120_00 } }));
      const c = await checkBill(d as BillDoc);
      expect(c.total?.matches).toBe(false);
      expect(c.blockers).toContain('Base + GST doesn’t match the bill total.');
    });

    it('blocks duplicate invoices from the same vendor', async () => {
      await submitted();
      const d = await saveDraft(requester, await completeInput({ invoiceNo: ' se/114 ' }));
      const c = await checkBill(d as BillDoc);
      expect(c.duplicates).toHaveLength(1);
      expect(c.blockers.join(' ')).toMatch(/already submitted/);
      await updateRules(finance, { ...DEFAULT_RULES, blockDuplicates: false });
      expect((await checkBill(d as BillDoc)).blockers).toEqual([]);
    });
  });

  describe('submit and approve', () => {
    it('submits to L1, emails them, and goes to finance after L1 when L2 is not needed', async () => {
      const b = await submitted();
      expect(b.status).toBe('awaiting_l1');
      expect(String(b.l1ApproverId)).toBe(l1.id);
      expect(b.vendorName).toBe((await Vendor.findById(vendorId))!.legalName);
      expect(sent[0].to).toEqual([team.l1.email]);

      expect(await approvalQueue(l1)).toHaveLength(1);
      await expect(decideBill(l2, String(b._id), { decision: 'approve' })).rejects.toThrow();
      const approved = await decideBill(l1, String(b._id), { decision: 'approve' });
      expect(approved.status).toBe('awaiting_finance');
      expect(approved.payment?.tdsSection).toBe('194C');
      expect(approved.payment?.tdsAmount).toBe(678_00);
      expect(approved.payment?.net).toBe(40_002_00 - 678_00);
      expect(approved.dueDate).toBeTruthy();
      expect(sent.at(-1)!.to).toContain(team.admin.email);
    });

    it('needs L2 above the limit, with a note from L1', async () => {
      const b = await submitted({ amounts: { base: 5_00_000_00, cgst: 45_000_00, sgst: 45_000_00, igst: 0, total: 5_90_000_00 } });
      expect(b.needsL2).toBe(true);
      expect(b.l2Reasons).toEqual(['over_limit']);
      await expect(decideBill(l1, String(b._id), { decision: 'approve' })).rejects.toThrow(/note/);
      const at2 = await decideBill(l1, String(b._id), { decision: 'approve', comment: 'Checked quotes' });
      expect(at2.status).toBe('awaiting_l2');
      expect(at2.l1Note).toBe('Checked quotes');
      expect(sent.at(-1)!.to).toEqual([team.l2.email]);
      const done = await decideBill(l2, String(b._id), { decision: 'approve' });
      expect(done.status).toBe('awaiting_finance');
    });

    it('needs L2 and a reason when over the email approval', async () => {
      const u = await saveUpload(requester, { name: 'a.eml', data: Buffer.from('From: x\nSubject: ok\n\nok') }, 'approval');
      const a = await createApproval(requester, { kind: 'email', amount: 30_000_00, approvedBy: 'Priya', fileIds: [u.id] });
      const d = await saveDraft(requester, await completeInput({ envelope: { mode: 'email', approvalId: String(a._id) } }));
      expect((await checkBill(d as BillDoc)).blockers).toContain('Say why it’s over the approved amount.');
      await saveDraft(requester, await completeInput({ envelope: { mode: 'email', approvalId: String(a._id) }, overReason: 'Extra wiring' }), String(d._id));
      const b = await submitBill(requester, String(d._id));
      expect(b.l2Reasons).toEqual(['over_envelope']);
    });

    it('send back needs a reason and lets the requester fix and resubmit', async () => {
      const b = await submitted();
      await expect(decideBill(l1, String(b._id), { decision: 'send_back' })).rejects.toThrow(/Say why/);
      const back = await decideBill(l1, String(b._id), { decision: 'send_back', reasons: ['Wrong GSTIN'] });
      expect(back.status).toBe('sent_back');
      expect(sent.at(-1)!.to).toEqual([team.requester.email]);
      expect((await billCounts(requester)).sentBack).toBe(1);
      const again = await submitBill(requester, String(b._id));
      expect(again.status).toBe('awaiting_l1');
      expect(again.history.map((h: { action: string }) => h.action)).toEqual(['created', 'submitted', 'send_back', 'resubmitted']);
    });

    it('reject is final', async () => {
      const b = await submitted();
      await decideBill(l1, String(b._id), { decision: 'reject', comment: 'Not ours' });
      await expect(submitBill(requester, String(b._id))).rejects.toThrow(/already/);
    });

    it('lets the approver change the category, and records who', async () => {
      const b = await submitted();
      const other = await makeCategory({ name: 'Electrical' });
      const done = await decideBill(l1, String(b._id), { decision: 'approve', categoryId: String(other._id) });
      expect(String(done.categoryId)).toBe(String(other._id));
      expect(done.categoryChangedByName).toBe(team.l1.name);
    });

    it('approvers never decide their own bills', async () => {
      const both = await makeUser(['requester', 'approver_l1'], { baseCostCentreId: team.centre._id, l1ApproverId: team.l1._id, l2ApproverId: team.l2._id });
      const me = actorOf(both);
      const file = await saveUpload(me, { name: 'b.pdf', data: PDF }, 'bill');
      const d = await saveDraft(me, { ...(await completeInput()), billFileId: file.id, invoiceNo: 'OWN-1' });
      const b = await submitBill(me, String(d._id));
      await Bill.updateOne({ _id: b._id }, { l1ApproverId: both._id });
      await expect(decideBill(me, String(b._id), { decision: 'approve' })).rejects.toThrow();
    });

    it('creates a vendor for Finance to verify when the bill has a new one', async () => {
      const b = await submitted({ vendorId: null, vendorName: 'Brand New Traders', gstin: '29AAAAA1111A1Z1', invoiceNo: 'BN-1' });
      const v = await Vendor.findById(b.vendorId).lean();
      expect(v).toMatchObject({ legalName: 'Brand New Traders', status: 'to_verify' });
    });

    it('refuses to submit when approvers are not set up', async () => {
      const lonely = actorOf(await makeUser(['requester']));
      const d = await saveDraft(lonely, {});
      await expect(submitBill(lonely, String(d._id))).rejects.toThrow(/approvers/);
    });

    it('withdraws before L1 decides, not after', async () => {
      const b = await submitted();
      const w = await withdrawBill(requester, String(b._id));
      expect(w.status).toBe('draft');
      const b2 = await submitBill(requester, String(b._id));
      await decideBill(l1, String(b2._id), { decision: 'approve' });
      await expect(withdrawBill(requester, String(b2._id))).rejects.toThrow(/before Level 1/);
    });
  });

  describe('lists', () => {
    it('shows each person only what they may see, action-needed first', async () => {
      await saveDraft(requester, {});
      const b = await submitted();
      const other = await makeUser(['approver_l1']);
      expect((await listBills(requester)).total).toBe(2);
      expect((await listBills(finance)).total).toBe(1);
      expect((await listBills(l1)).rows[0]).toMatchObject({ id: String(b._id), actionNeeded: true, inQueueWith: team.l1.name });
      expect((await listBills(actorOf(other))).total).toBe(0);
      expect((await listBills(requester, { status: 'draft' })).total).toBe(1);
      expect((await listBills(requester, { q: 'se/114' })).total).toBe(1);
      expect((await billCounts(l1)).waitingForMe).toBe(1);
    });

    it('filters by the All Bills tiles', async () => {
      await saveDraft(requester, {});
      await submitted();
      expect((await listBills(requester, { view: 'drafts' })).total).toBe(1);
      expect((await listBills(requester, { view: 'process' })).total).toBe(1);
      expect((await listBills(requester, { view: 'paid_month' })).total).toBe(0);
      // The requester has nothing to act on; the L1 approver has the submitted bill.
      expect((await listBills(requester, { view: 'action' })).rows.every((r) => r.actionNeeded)).toBe(true);
      expect((await listBills(l1, { view: 'action' })).total).toBe(1);
      expect((await listBills(l1, { view: 'drafts' })).total).toBe(0);
    });
  });

  describe('extraction', () => {
    it('reads the bill, matches the vendor and suggests its usual category', async () => {
      await Vendor.updateOne({ _id: vendorId }, { usualCategoryId: team.category._id });
      setGenerate(async () =>
        JSON.stringify({ gstin: { value: '29ABCDE1234F1Z5', confidence: 'high' }, total: { value: '40002', confidence: 'high' }, category: { value: 'Repairs', confidence: 'high' } }),
      );
      const d = await saveDraft(requester, { billFileId: (await saveUpload(requester, { name: 'b.pdf', data: PDF }, 'bill')).id });
      const r = await extractBill(requester, String(d._id));
      expect(r.vendor?.id).toBe(vendorId);
      expect(r.suggestion).toMatchObject({ categoryId: String(team.category._id), confidence: 'high', source: 'vendor' });
      expect((await Bill.findById(d._id).lean())?.read).toBeTruthy();
    });

    it('suggests from how the vendor’s earlier bills were booked', async () => {
      const other = await makeCategory({ code: 'HK', name: 'Housekeeping' });
      for (let i = 0; i < 3; i++) await CategoryExample.create({ source: 'bill', vendorId, date: new Date(), categoryId: other._id });
      setGenerate(async () => JSON.stringify({ gstin: { value: '29ABCDE1234F1Z5', confidence: 'high' }, items: { value: 'Floor   cleaner', confidence: 'high' } }));
      const d = await saveDraft(requester, { billFileId: (await saveUpload(requester, { name: 'b.pdf', data: PDF }, 'bill')).id });
      const r = await extractBill(requester, String(d._id));
      expect(r.suggestion).toEqual({ categoryId: String(other._id), confidence: 'high', source: 'history' });
      expect(r.reading.items.value).toBe('Floor cleaner');
    });

    it('marks the total as edited when it differs from what was read', async () => {
      setGenerate(async () => JSON.stringify({ total: { value: '40000', confidence: 'high' } }));
      const d = await saveDraft(requester, await completeInput());
      await extractBill(requester, String(d._id));
      const c = await checkBill((await Bill.findById(d._id).lean()) as BillDoc);
      expect(c.totalEdited).toBe(true);
    });

    it('needs an uploaded bill', async () => {
      const d = await saveDraft(requester, {});
      await expect(extractBill(requester, String(d._id))).rejects.toThrow(/Upload/);
    });
  });

  it('records outgoing emails in the outbox', async () => {
    await submitted();
    expect(await EmailOutbox.countDocuments({ status: 'sent' })).toBe(1);
  });
});
