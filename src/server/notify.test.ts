import { EmailOutbox } from '@/models/Support';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { makeTeam, makeUser } from '../../tests/factories';
import { notifyBill, sendEmail, setSender } from './notify';

describe('notifications', () => {
  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(resetTestDb);
  afterEach(() => setSender(null));

  it('logs to the outbox when SMTP is not set up', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    await sendEmail({ to: ['a@kidoschools.in', 'a@kidoschools.in', ''], subject: 'Hi', text: 'Body' });
    const rows = await EmailOutbox.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ to: ['a@kidoschools.in'], status: 'logged' });
  });

  it('records sent and failed emails without throwing', async () => {
    setSender(async () => {});
    await sendEmail({ to: ['a@kidoschools.in'], subject: 'ok', text: 't' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setSender(async () => {
      throw new Error('SMTP down');
    });
    await expect(sendEmail({ to: ['a@kidoschools.in'], subject: 'bad', text: 't' })).resolves.toBeUndefined();
    const rows = await EmailOutbox.find().sort({ createdAt: 1 }).lean();
    expect(rows.map((r) => r.status)).toEqual(['sent', 'failed']);
    expect(rows[1].error).toBe('SMTP down');
  });

  it('emails the right person for each bill event', async () => {
    const sent: { to: string[]; subject: string; text: string }[] = [];
    setSender(async (e) => {
      sent.push(e);
    });
    const { requester, l1, l2 } = await makeTeam();
    const fin = await makeUser(['finance']);
    const bill = { _id: 'b1', number: 'KB-2026-0001', vendorName: 'Sharma', amounts: { total: 4_000_200 }, requesterId: requester._id, l1ApproverId: l1._id, l2ApproverId: l2._id, urgent: true };

    await notifyBill('submitted', bill, { actorName: 'Ravi' });
    await notifyBill('needs_l2', bill, { actorName: 'Lata', comment: 'Over the PO' });
    await notifyBill('sent_back', bill, { actorName: 'Lata', comment: 'Wrong GSTIN' });
    await notifyBill('to_finance', bill, { actorName: 'Lata' });

    expect(sent[0].to).toEqual([l1.email]);
    expect(sent[0].text).toContain('₹40,002.00 · Urgent');
    expect(sent[0].text).toContain('http://localhost:3000/bills/b1');
    expect(sent[1].to).toEqual([l2.email]);
    expect(sent[1].text).toContain('Over the PO');
    expect(sent[2].to).toEqual([requester.email]);
    expect(sent[2].text).toContain('Wrong GSTIN');
    expect(sent[3].to).toContain(fin.email);
  });
});
