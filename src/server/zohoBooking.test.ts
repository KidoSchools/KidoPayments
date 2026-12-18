import { Bill } from '@/models/Bill';
import { CostCategory } from '@/models/Masters';
import { FileObject } from '@/models/Support';
import { startOfDay } from '@/lib/dates';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeCentre, makeTeam, makeUser, makeVendor } from '../../tests/factories';
import type { Actor } from './context';
import { setSender } from './notify';
import { markPaid, paymentRunOverview } from './payments';
import { setStorage } from './storage';
import { resetZohoToken } from './zoho';
import { bookBillsInZoho, refreshUtrsFromZoho, runBillIds } from './zohoBooking';

const AMELIO_ORG = '222';
const runDate = startOfDay(new Date('2026-12-24T00:00:00+05:30'));

interface FakeZoho {
  bills: { org: string | null; body: Record<string, unknown> }[];
  attachments: string[];
  /** What GET /bills/{id} answers: balance and payments. */
  zohoBills: Record<string, { balance: number; payments: { reference_number?: string; date?: string }[] }>;
}

/** A fake Zoho Books with Amelio's accounts, taxes, branches and reporting tags. */
function fakeZoho(): FakeZoho {
  const z: FakeZoho = { bills: [], attachments: [], zohoBills: {} };
  let next = 1;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\/books\/v3/, '');
      const ok = (body: Record<string, unknown>) => Response.json({ code: 0, ...body });
      if (path === '/oauth/v2/token') return Response.json({ access_token: 'test-access', expires_in: 3600 });
      if (path === '/chartofaccounts')
        return ok({
          chartofaccounts: [{ account_id: 'acc-rep', account_name: 'Repairs & Maintenance' }],
          page_context: { has_more_page: false },
        });
      if (path === '/settings/taxes' && url.searchParams.get('is_tds_request'))
        return ok({
          taxes: [
            {
              tax_id: 'tds-c2',
              tax_name: 'Payment of contractors for Others',
              tax_percentage: 2,
              tax_specific_type: 'payment_contractors_and_professionals',
              status: 'Active',
            },
          ],
        });
      if (path === '/settings/taxes')
        return ok({
          taxes: [
            { tax_id: 'gst18', tax_name: 'GST18', tax_percentage: 18, tax_type: 'tax_group' },
            {
              tax_id: 'igst18',
              tax_name: 'IGST18',
              tax_percentage: 18,
              tax_type: 'tax',
              tax_specific_type: 'igst',
            },
            {
              tax_id: 'cgst9',
              tax_name: 'CGST9',
              tax_percentage: 9,
              tax_type: 'tax',
              tax_specific_type: 'cgst',
            },
          ],
        });
      if (path === '/locations')
        return ok({
          locations: [
            { location_id: 'loc-tn', location_name: 'TamilNadu Branch', address: { state_code: 'TN' } },
          ],
        });
      if (path === '/reportingtags')
        return ok({
          tags: [
            { tag_id: 'tag-retail', tag_name: 'Retail & Tech Park' },
            { tag_id: 'tag-corp', tag_name: 'Corporate' },
          ],
        });
      if (path === '/reportingtags/options')
        return ok({
          options:
            url.searchParams.get('tag_id') === 'tag-corp'
              ? [{ option_id: 'opt-corp', option_name: 'Corporate' }]
              : [{ option_id: 'opt-wtc', option_name: 'WTC Brigade' }],
        });
      if (path === '/bills' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        z.bills.push({ org: url.searchParams.get('organization_id'), body });
        const id = `zb${next++}`;
        z.zohoBills[id] = { balance: 116, payments: [] };
        // Zoho's total is after TDS.
        return ok({ bill: { bill_id: id, total: 11_600 } });
      }
      const attach = path.match(/^\/bills\/([^/]+)\/attachment$/);
      if (attach) {
        z.attachments.push(attach[1]);
        return ok({});
      }
      const one = path.match(/^\/bills\/([^/]+)$/);
      if (one) return ok({ bill: z.zohoBills[one[1]] });
      return Response.json({ code: 1, message: `not faked: ${path}` }, { status: 404 });
    }),
  );
  return z;
}

describe('booking bills in Zoho Books and reading UTRs back', () => {
  let finance: Actor;
  let team: Awaited<ReturnType<typeof makeTeam>>;
  const savedEnv = { ...process.env };
  const files = new Map<string, Buffer>();

  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(async () => {
    await resetTestDb();
    resetZohoToken();
    setSender(async () => {});
    setStorage({
      put: async (k, d) => void files.set(k, d),
      get: async (k) => files.get(k)!,
      remove: async (k) => void files.delete(k),
    });
    vendor = undefined;
    team = await makeTeam();
    finance = actorOf(await makeUser(['finance']));
    Object.assign(process.env, {
      ZOHO_CLIENT_ID: 'cid',
      ZOHO_CLIENT_SECRET: 'secret',
      ZOHO_REFRESH_TOKEN: 'refresh',
      ZOHO_KIDO_ORG_ID: '111',
      ZOHO_AMELIO_ORG_ID: AMELIO_ORG,
    });
    await CostCategory.updateOne({ _id: team.category._id }, { zohoAccount: 'Repairs & Maintenance' });
    await team.centre.updateOne({ name: 'WTC Brigade', company: 'amelio' });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setSender(null);
    setStorage(null);
    process.env = { ...savedEnv };
  });

  let vendor: Awaited<ReturnType<typeof makeVendor>> | undefined;
  async function scheduledBill(number: string, over: Record<string, unknown> = {}) {
    vendor ??= await makeVendor({
      legalName: 'Sample Traders Pvt Ltd',
      gstin: '33ABCDE1234F1Z5',
      gstRegistered: true,
      zoho: { amelio: { contactId: 'v-amelio', name: 'Sample Traders', by: 'gstin' } },
    });
    return Bill.create({
      number,
      requesterId: team.requester._id,
      status: 'scheduled',
      vendorId: vendor._id,
      vendorName: 'Sample Traders',
      gstin: '33ABCDE1234F1Z5',
      invoiceNo: 'ST/77',
      invoiceDate: new Date('2026-12-01T00:00:00+05:30'),
      billedTo: 'amelio',
      billedToGstin: '33AAACA1234B1Z5',
      vendorState: 'TN',
      amounts: { base: 10_000_00, cgst: 900_00, sgst: 900_00, igst: 0, total: 11_800_00 },
      split: { method: 'single', rows: [{ costCentreId: team.centre._id, pct: 100, amount: 11_800_00 }] },
      categoryId: team.category._id,
      payment: {
        runDate,
        tdsSection: '194C',
        tdsRate: 2,
        tdsAmount: 200_00,
        net: 11_600_00,
        scheduledAt: new Date(),
      },
      ...over,
    });
  }

  it('books the run’s bills in the billed-to company’s Zoho Books, once, with the bill attached', async () => {
    const z = fakeZoho();
    const file = await FileObject.create({
      key: 'bills/a.pdf',
      name: 'invoice.pdf',
      contentType: 'application/pdf',
      size: 4,
      uploadedBy: finance.id,
    });
    files.set('bills/a.pdf', Buffer.from('%PDF'));
    const a = await scheduledBill('KB-2026-0001', { billFileId: file._id });

    const ids = await runBillIds(runDate);
    expect(ids).toEqual([String(a._id)]);
    const r = await bookBillsInZoho(finance, ids);
    expect(r).toEqual({
      booked: [
        { billId: String(a._id), number: 'KB-2026-0001', zohoBillId: 'zb1', differs: false, attached: true },
      ],
      held: [],
    });
    expect(z.bills).toHaveLength(1);
    expect(z.bills[0].org).toBe(AMELIO_ORG);
    expect(z.bills[0].body).toMatchObject({
      vendor_id: 'v-amelio',
      bill_number: 'ST/77',
      reference_number: 'KB-2026-0001',
      location_id: 'loc-tn',
      source_of_supply: 'TN',
      destination_of_supply: 'TN',
      line_items: [
        {
          account_id: 'acc-rep',
          rate: 10_000,
          tax_id: 'gst18',
          tds_tax_id: 'tds-c2',
          tags: [{ tag_id: 'tag-retail', tag_option_id: 'opt-wtc' }],
        },
      ],
    });
    expect(z.attachments).toEqual(['zb1']);
    const saved = await Bill.findById(a._id).lean();
    expect(saved?.zoho).toMatchObject({ company: 'amelio', billId: 'zb1', total: 11_600_00 });
    expect(saved?.history.at(-1)).toMatchObject({ action: 'booked_in_zoho' });
    const view = await paymentRunOverview(finance, runDate);
    expect([...view.inRun, ...view.notInRun].find((row) => row.id === String(a._id))?.zohoBooked).toBe(true);

    // Booking again does nothing.
    expect(await bookBillsInZoho(finance, ids)).toEqual({ booked: [], held: [] });
    expect(z.bills).toHaveLength(1);
  });

  it('holds a bill Zoho can’t take, with the shared message and everything missing', async () => {
    const z = fakeZoho();
    const other = await makeCentre({ name: 'Hitech City', company: 'amelio' });
    const b = await scheduledBill('KB-2026-0002', {
      billedToGstin: '36AAACA1234B1Z5',
      split: { method: 'single', rows: [{ costCentreId: other._id, pct: 100, amount: 11_800_00 }] },
    });
    const r = await bookBillsInZoho(finance, [String(b._id)]);
    expect(r.booked).toEqual([]);
    expect(r.held).toEqual([
      {
        billId: String(b._id),
        number: 'KB-2026-0002',
        message:
          'This bill can’t be booked in Amelio Early Education’s Zoho Books yet: something it uses isn’t set up there. Set it up in Zoho Books, then book it again.',
        missing: ['A branch in Telangana', 'The reporting tag option “Hitech City”'],
      },
    ]);
    expect(z.bills).toEqual([]);
    expect((await Bill.findById(b._id).lean())?.zoho?.billId).toBeFalsy();
  });

  it('only lets Finance book, and only bills in the bank file', async () => {
    fakeZoho();
    const b = await scheduledBill('KB-2026-0003', { status: 'awaiting_finance' });
    expect(await bookBillsInZoho(finance, [String(b._id)])).toEqual({ booked: [], held: [] });
    await expect(bookBillsInZoho(actorOf(team.requester), [String(b._id)])).rejects.toThrow();
  });

  it('marks bills paid once Zoho shows them fully paid, with the payment’s reference as the UTR', async () => {
    const z = fakeZoho();
    const a = await scheduledBill('KB-2026-0004');
    const b = await scheduledBill('KB-2026-0005');
    const c = await scheduledBill('KB-2026-0006');
    const d = await scheduledBill('KB-2026-0007');
    await bookBillsInZoho(
      finance,
      [a, b, c, d].map((x) => String(x._id)),
    );
    z.zohoBills.zb1 = {
      balance: 0,
      payments: [{ reference_number: 'UTIBR52026122400001', date: '2026-12-24' }],
    };
    z.zohoBills.zb2 = { balance: 0, payments: [{ reference_number: '', date: '2026-12-24' }] };
    z.zohoBills.zb3 = { balance: 50, payments: [{ reference_number: 'PART1', date: '2026-12-24' }] };

    // The daily job runs with no one signed in.
    const r = await refreshUtrsFromZoho(null);
    expect(r).toEqual({
      checked: 4,
      paid: [{ number: 'KB-2026-0004', utr: 'UTIBR52026122400001' }],
      noUtr: ['KB-2026-0005'],
      partly: ['KB-2026-0006'],
      failed: [],
    });
    const paid = await Bill.findById(a._id).lean();
    expect(paid?.status).toBe('paid');
    expect(paid?.payment).toMatchObject({
      utr: 'UTIBR52026122400001',
      utrFrom: 'zoho',
      paidAt: startOfDay(new Date('2026-12-24T00:00:00+05:30')),
    });
    expect(paid?.history.at(-1)).toMatchObject({
      action: 'paid',
      byName: 'Zoho Books',
      comment: 'UTR UTIBR52026122400001 (from Zoho Books)',
    });
    expect((await Bill.findById(d._id).lean())?.status).toBe('scheduled');

    // Finance can still type a UTR for a bill paid outside Zoho.
    await markPaid(finance, { paidOn: '2026-12-24', bills: [{ billId: String(b._id), utr: 'HDFC12345' }] });
    expect((await refreshUtrsFromZoho(finance)).checked).toBe(2);
    await expect(refreshUtrsFromZoho(actorOf(team.requester))).rejects.toThrow();
  });
});
