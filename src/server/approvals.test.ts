import { Bill } from '@/models/Bill';
import { FileObject } from '@/models/Support';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeUser } from '../../tests/factories';
import { createApproval, getApprovalLedger, listApprovals } from './approvals';
import type { Actor } from './context';

describe('approvals (email / PO)', () => {
  let requester: Actor;
  let fileId: string;
  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(async () => {
    await resetTestDb();
    const u = await makeUser(['requester']);
    requester = actorOf(u);
    fileId = String((await FileObject.create({ key: `k/${Math.random()}`, name: 'a.eml', contentType: 'message/rfc822', size: 10, uploadedBy: u._id }))._id);
  });

  it('numbers email approvals EA-YYYY-NNNN', async () => {
    const a = await createApproval(requester, { kind: 'email', amount: 15_000_000, approvedBy: 'Priya', fileIds: [fileId] });
    const b = await createApproval(requester, { kind: 'email', amount: 100, approvedBy: 'Priya', fileIds: [fileId] });
    const y = new Date().getUTCFullYear();
    expect(a.ref).toBe(`EA-${y}-0001`);
    expect(b.ref).toBe(`EA-${y}-0002`);
  });

  it('needs a PO number and refuses duplicates', async () => {
    await expect(createApproval(requester, { kind: 'po', amount: 100, fileIds: [fileId] })).rejects.toThrow();
    await createApproval(requester, { kind: 'po', ref: 'po-77', amount: 100, fileIds: [fileId] });
    await expect(createApproval(requester, { kind: 'po', ref: 'PO-77', amount: 100, fileIds: [fileId] })).rejects.toThrow(/already/);
  });

  it('only attaches your own files', async () => {
    const other = actorOf(await makeUser(['requester']));
    await expect(createApproval(other, { kind: 'email', amount: 100, approvedBy: 'X', fileIds: [fileId] })).rejects.toThrow(/uploaded/);
  });

  it('works out usage from bills charged against it', async () => {
    const a = await createApproval(requester, { kind: 'email', amount: 10_000_00, approvedBy: 'Priya', fileIds: [fileId] });
    const base = { requesterId: requester.id, 'envelope.mode': 'email', 'envelope.approvalId': a._id };
    await Bill.create({ ...base, number: 'KB-1', status: 'paid', amounts: { total: 3_000_00 } });
    await Bill.create({ ...base, number: 'KB-2', status: 'awaiting_l1', amounts: { total: 4_000_00 } });
    await Bill.create({ ...base, number: 'KB-3', status: 'draft', amounts: { total: 9_000_00 } });
    const [summary] = await listApprovals({ forBill: { total: 5_000_00 } });
    expect(summary.usage).toMatchObject({ paid: 3_000_00, pending: 4_000_00, thisBill: 5_000_00, overBy: 2_000_00 });
    const ledger = await getApprovalLedger(String(a._id));
    expect(ledger.bills.map((b) => b.number).sort()).toEqual(['KB-1', 'KB-2']);
  });

  it('searches by text', async () => {
    await createApproval(requester, { kind: 'email', amount: 100, approvedBy: 'Priya', purpose: 'AC servicing', fileIds: [fileId] });
    expect(await listApprovals({ q: 'servicing' })).toHaveLength(1);
    expect(await listApprovals({ q: 'painting' })).toHaveLength(0);
  });
});
