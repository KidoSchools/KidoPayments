import { Bill } from '@/models/Bill';
import { Vendor } from '@/models/Vendor';
import { addDays, todayIST } from '@/lib/dates';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeTeam, makeUser, makeVendor } from '../../tests/factories';
import type { Actor } from './context';
import { setSender } from './notify';
import { bankUploadFile, paymentRunOverview } from './payments';
import { refreshVendorsFromZoho, zohoVendorStatus } from './vendors';
import { resetZohoToken } from './zoho';

const KIDO_ORG = '111';
const AMELIO_ORG = '222';

/** A fake Zoho Books: a token endpoint and each organisation's vendors, two per page. */
function fakeZoho(vendorsByOrg: Record<string, Record<string, unknown>[]>) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname === '/oauth/v2/token') return Response.json({ access_token: 'test-access', expires_in: 3600 });
    const all = vendorsByOrg[url.searchParams.get('organization_id') ?? ''] ?? [];
    const page = Number(url.searchParams.get('page') ?? 1);
    return Response.json({ code: 0, message: 'success', contacts: all.slice((page - 1) * 2, page * 2), page_context: { has_more_page: page * 2 < all.length } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

describe('vendors from Zoho Books', () => {
  let finance: Actor;
  let team: Awaited<ReturnType<typeof makeTeam>>;
  const savedEnv = { ...process.env };

  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(async () => {
    await resetTestDb();
    resetZohoToken();
    setSender(async () => {});
    Object.assign(process.env, {
      ZOHO_CLIENT_ID: 'cid',
      ZOHO_CLIENT_SECRET: 'secret',
      ZOHO_REFRESH_TOKEN: 'refresh',
      ZOHO_KIDO_ORG_ID: KIDO_ORG,
      ZOHO_AMELIO_ORG_ID: AMELIO_ORG,
      BANK_KIDO_ACCOUNT: '900000000000001',
      BANK_AMELIO_ACCOUNT: '900000000000002',
    });
    team = await makeTeam();
    finance = actorOf(await makeUser(['finance']));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setSender(null);
    process.env = { ...savedEnv };
  });

  it('links vendors in each company’s Zoho Books, across pages, and unlinks ones no longer there', async () => {
    const sharma = await makeVendor({ legalName: 'Sharma Electricals Pvt Ltd', gstin: '29ABCDE1234F1Z5' });
    const metro = await makeVendor({ legalName: 'Metro Caterers' });
    await Vendor.updateOne({ _id: metro._id }, { $set: { 'zoho.kido': { contactId: 'old', name: 'Metro Caterers' } } });
    fakeZoho({
      [KIDO_ORG]: [
        { contact_id: 'k1', contact_name: 'Sharma Electricals', gst_no: '29ABCDE1234F1Z5', status: 'active' },
        { contact_id: 'k2', contact_name: 'Someone Else', status: 'active' },
        { contact_id: 'k3', contact_name: 'Third Vendor', status: 'active' },
      ],
      [AMELIO_ORG]: [{ contact_id: 'a1', contact_name: 'Metro Caterers', status: 'active' }],
    });

    const r = await refreshVendorsFromZoho(finance);
    expect(r.companies).toEqual([
      { company: 'kido', inZoho: 3, found: 1, notFound: 1 },
      { company: 'amelio', inZoho: 1, found: 1, notFound: 1 },
    ]);
    const s = (await Vendor.findById(sharma._id).lean())!.zoho!;
    expect(s.kido).toEqual({ contactId: 'k1', name: 'Sharma Electricals', by: 'gstin' });
    expect(s.amelio).toBeUndefined();
    const m = (await Vendor.findById(metro._id).lean())!.zoho!;
    expect(m.kido).toBeUndefined();
    expect(m.amelio).toMatchObject({ contactId: 'a1', by: 'name' });
    expect((await zohoVendorStatus()).checkedAt).toEqual(r.checkedAt);
  });

  it('reads a shared test organisation once', async () => {
    process.env.ZOHO_AMELIO_ORG_ID = KIDO_ORG;
    const calls = fakeZoho({ [KIDO_ORG]: [{ contact_id: 'k1', contact_name: 'Solo', status: 'active' }] });
    await makeVendor({ legalName: 'Solo' });
    await refreshVendorsFromZoho(finance);
    expect(calls.filter((p) => p.endsWith('/contacts'))).toHaveLength(1);
  });

  it('is for Finance and admins, and needs Zoho to be connected', async () => {
    fakeZoho({});
    await expect(refreshVendorsFromZoho(actorOf(await makeUser(['requester'])))).rejects.toThrow(/access/);
    process.env.ZOHO_REFRESH_TOKEN = '';
    await expect(refreshVendorsFromZoho(finance)).rejects.toThrow(/isn’t connected/);
  });

  it('holds bills out of the payment run and bank file until the vendor is in the billed-to company’s Zoho', async () => {
    const runDate = addDays(todayIST(), 3);
    const v = await makeVendor({ legalName: 'Sharma', bank: { holder: 'Sharma', account: '123456789012', ifsc: 'HDFC0001234' } });
    const bill = await Bill.create({
      number: 'KB-2026-0001',
      requesterId: team.requester._id,
      status: 'awaiting_finance',
      vendorId: v._id,
      vendorName: 'Sharma',
      invoiceNo: 'INV-1',
      amounts: { base: 100_00, cgst: 0, sgst: 0, igst: 0, total: 100_00 },
      split: { method: 'single', rows: [{ costCentreId: team.centre._id, pct: 100, amount: 100_00 }] },
      categoryId: team.category._id,
      payment: { runDate, net: 100_00, tdsSection: 'none' },
      billedTo: 'amelio',
    });
    // In Kid-O's Zoho only: still held for an Amelio bill.
    await Vendor.updateOne({ _id: v._id }, { $set: { 'zoho.kido': { contactId: 'k1', name: 'Sharma' } } });
    let o = await paymentRunOverview(finance, runDate);
    expect(o.notInRun.map((r) => r.notReady)).toEqual(['vendor_not_in_zoho']);
    await expect(bankUploadFile(finance, runDate, [String(bill._id)])).rejects.toThrow(/isn’t in Amelio Early Education’s Zoho Books/);

    await Vendor.updateOne({ _id: v._id }, { $set: { 'zoho.amelio': { contactId: 'a1', name: 'Sharma' } } });
    o = await paymentRunOverview(finance, runDate);
    expect(o.inRun.map((r) => r.number)).toEqual(['KB-2026-0001']);
    await expect(bankUploadFile(finance, runDate, [String(bill._id)])).resolves.toBeInstanceOf(Buffer);
  });
});
