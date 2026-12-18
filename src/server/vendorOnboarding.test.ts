import { Bill } from '@/models/Bill';
import { Vendor } from '@/models/Vendor';
import { addDays, todayIST } from '@/lib/dates';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeTeam, makeUser, makeVendor } from '../../tests/factories';
import { decideBill } from './bills';
import type { Actor } from './context';
import { canOpenFile } from './files';
import { setSender } from './notify';
import { bankUploadFile, paymentRunOverview, updatePayment } from './payments';
import {
  countVendorsToVerify,
  listVendors,
  refreshVendorDetailsFromZoho,
  refreshVendorsFromZoho,
  saveVendor,
  saveVendorDetails,
  sendVendorToZoho,
  setVendorStatus,
} from './vendors';
import { resetZohoToken } from './zoho';
import { FileObject } from '@/models/Support';

const KIDO_ORG = '111';
const AMELIO_ORG = '222';
const BANK = { holder: 'Sample Traders', account: '50100012345678', ifsc: 'HDFC0000001' };

const sent: { org: string | null; body: Record<string, unknown> }[] = [];

/** A fake Zoho Books: token, vendor lists per organisation and one vendor's full record. */
function fakeZoho(vendorsByOrg: Record<string, Record<string, unknown>[]>, details: Record<string, Record<string, unknown>> = {}) {
  const calls: string[] = [];
  sent.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      if (url.pathname === '/oauth/v2/token') return Response.json({ access_token: 'test-access', expires_in: 3600 });
      if (init?.method === 'POST' && url.pathname.endsWith('/contacts')) {
        sent.push({ org: url.searchParams.get('organization_id'), body: JSON.parse(String(init.body)) });
        return Response.json({ code: 0, contact: { contact_id: 'new1', contact_name: JSON.parse(String(init.body)).contact_name } });
      }
      const one = url.pathname.match(/\/contacts\/([^/]+)$/);
      if (one) return Response.json({ code: 0, contact: details[one[1]] ?? {} });
      return Response.json({ code: 0, contacts: vendorsByOrg[url.searchParams.get('organization_id') ?? ''] ?? [], page_context: { has_more_page: false } });
    }),
  );
  return calls;
}

describe('vendor onboarding and verification', () => {
  let finance: Actor;
  let requester: Actor;
  let team: Awaited<ReturnType<typeof makeTeam>>;
  const savedEnv = { ...process.env };

  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(async () => {
    await resetTestDb();
    resetZohoToken();
    setSender(async () => {});
    team = await makeTeam();
    finance = actorOf(await makeUser(['finance']));
    requester = actorOf(team.requester);
    Object.assign(process.env, { BANK_IFSC_PREFIX: 'UTIB', BANK_KIDO_ACCOUNT: '900000000000001', BANK_AMELIO_ACCOUNT: '900000000000002' });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setSender(null);
    process.env = { ...savedEnv };
  });

  const connectZoho = () =>
    Object.assign(process.env, { ZOHO_CLIENT_ID: 'cid', ZOHO_CLIENT_SECRET: 'secret', ZOHO_REFRESH_TOKEN: 'refresh', ZOHO_KIDO_ORG_ID: KIDO_ORG, ZOHO_AMELIO_ORG_ID: AMELIO_ORG });

  async function billFor(vendorId: unknown, over: Record<string, unknown> = {}) {
    return Bill.create({
      number: `KB-2026-${String(Math.floor(Math.random() * 9000) + 1000)}`,
      requesterId: team.requester._id,
      status: 'awaiting_l1',
      l1ApproverId: team.l1._id,
      l2ApproverId: team.l2._id,
      vendorId,
      vendorName: 'Sample Traders',
      invoiceNo: 'INV-1',
      billedTo: 'amelio',
      amounts: { base: 10_000_00, cgst: 900_00, sgst: 900_00, igst: 0, total: 11_800_00 },
      split: { method: 'single', rows: [{ costCentreId: team.centre._id, pct: 100, amount: 11_800_00 }] },
      categoryId: team.category._id,
      submittedAt: new Date(),
      ...over,
    });
  }
  const approve = async (bill: { _id: unknown }) => decideBill(actorOf(team.l1), String(bill._id), { decision: 'approve' });
  const tdsRows = [{ categoryId: null, section: '194C' as const, rate: 2 }];

  it('leaves TDS off until the vendor is verified, then applies the vendor’s TDS', async () => {
    const vendor = await makeVendor({ legalName: 'Sample Traders', status: 'to_verify' });
    const bill = await billFor(vendor._id);
    const approved = await approve(bill);
    expect(approved.status).toBe('awaiting_finance');
    expect(approved.payment?.tdsSection).toBeUndefined();
    expect(approved.payment?.net).toBe(11_800_00);
    expect(approved.payment?.runDate).toBeInstanceOf(Date);

    // Held in the run with the reason, and the bank file refuses it.
    const run = await paymentRunOverview(finance);
    expect(run.notInRun.map((r) => [r.number, r.notReady, r.tdsSet])).toEqual([[bill.number, 'bank_missing', false]]);
    await expect(bankUploadFile(finance, addDays(todayIST(), 3), [String(bill._id)])).rejects.toThrow();

    await saveVendor(finance, { legalName: 'Sample Traders', pan: 'ABCDE1234F', bank: BANK, tdsRates: tdsRows }, { id: String(vendor._id), verify: true });
    const after = (await Bill.findById(bill._id).lean())!;
    expect(after.payment).toMatchObject({ tdsSection: '194C', tdsRate: 2, tdsAmount: 200_00, net: 11_600_00, tdsBy: 'vendor' });
  });

  it('works out TDS at approval when the vendor is already verified', async () => {
    const vendor = await makeVendor({ bank: BANK, tdsRates: [{ categoryId: null, section: '194J', rate: 10 }] });
    const approved = await approve(await billFor(vendor._id));
    expect(approved.payment).toMatchObject({ tdsSection: '194J', tdsRate: 10, tdsAmount: 1_000_00, net: 10_800_00, tdsBy: 'vendor' });
  });

  it('never overwrites TDS Finance set on the bill', async () => {
    const vendor = await makeVendor({ status: 'to_verify' });
    const bill = await billFor(vendor._id);
    await approve(bill);
    await updatePayment(finance, String(bill._id), { tdsSection: '194J', tdsRate: 5 });
    await Vendor.updateOne({ _id: vendor._id }, { $set: { pan: 'ABCDE1234F', bank: BANK, tdsRates: tdsRows } });
    await setVendorStatus(finance, String(vendor._id), 'verified');
    expect((await Bill.findById(bill._id).lean())!.payment).toMatchObject({ tdsSection: '194J', tdsRate: 5, tdsAmount: 500_00, tdsBy: 'finance' });
  });

  it('lets the requester fill in the onboarding form for their new vendor, but not TDS or other vendors', async () => {
    const vendor = await makeVendor({ legalName: 'Sample Traders', status: 'to_verify', source: 'bill', createdBy: team.requester._id });
    const other = await makeVendor({ legalName: 'Someone Else', status: 'to_verify' });
    const verified = await makeVendor({ legalName: 'Verified One' });
    await billFor(verified._id);

    const file = await FileObject.create({ key: 'vendor/x.pdf', name: 'cheque.pdf', contentType: 'application/pdf', size: 10, uploadedBy: team.admin._id, purpose: 'vendor' });
    const saved = await saveVendorDetails(requester, String(vendor._id), {
      legalName: 'Sample Traders Pvt Ltd',
      businessType: 'proprietor',
      city: 'Chennai',
      pin: '600001',
      bank: { ...BANK, bankName: 'HDFC Bank', branch: 'Anna Nagar' },
      documents: [{ kind: 'cheque', fileId: String(file._id) }],
      // Not the requester's to set: ignored.
      ...({ tdsRates: [{ categoryId: null, section: '194J', rate: 10 }], status: 'verified' } as object),
    });
    expect(saved).toMatchObject({ legalName: 'Sample Traders Pvt Ltd', entityType: 'individual', city: 'Chennai', status: 'to_verify', bank: { bankName: 'HDFC Bank', account: BANK.account } });
    expect(saved.tdsRates).toEqual([]);
    // The requester can open documents on their vendor.
    expect(await canOpenFile(requester, String(file._id))).toBe(true);

    await expect(saveVendorDetails(requester, String(other._id), { legalName: 'X' })).rejects.toThrow(/not found/i);
    await expect(saveVendorDetails(requester, String(verified._id), { legalName: 'X' })).rejects.toThrow(/not found/i);
    await expect(saveVendorDetails(finance, String(vendor._id), { legalName: 'X' })).rejects.toThrow();
    await expect(saveVendorDetails(requester, String(vendor._id), { legalName: 'Sample', pin: '12' })).rejects.toThrow();
  });

  it('counts and lists only the vendors that bills are waiting on', async () => {
    const needed = await makeVendor({ legalName: 'Needed', status: 'to_verify' });
    await makeVendor({ legalName: 'Only In Zoho', status: 'to_verify', source: 'zoho' });
    await billFor(needed._id);
    const drafted = await makeVendor({ legalName: 'On a draft only', status: 'to_verify' });
    await billFor(drafted._id, { status: 'draft' });
    expect(await countVendorsToVerify()).toBe(1);
    expect((await listVendors({ status: 'needed' })).map((v) => v.legalName)).toEqual(['Needed']);
    expect((await listVendors({ status: 'to_verify' })).length).toBe(3);
  });

  it('adds Zoho-only vendors once, links both companies and fills details for vendors bills wait on', async () => {
    connectZoho();
    const waiting = await makeVendor({ legalName: 'Sample Traders', gstin: '33ABCDE1234F1Z5', status: 'to_verify', city: 'Typed City' });
    await billFor(waiting._id);
    const calls = fakeZoho(
      {
        [KIDO_ORG]: [
          { contact_id: 'k1', contact_name: 'Sample Traders', gst_no: '33ABCDE1234F1Z5', status: 'active' },
          { contact_id: 'k2', contact_name: 'Metro Caterers', company_name: 'Metro Caterers LLP', gst_no: '29AAAFM1234B1Z1', status: 'active' },
          { contact_id: 'k3', contact_name: 'Old Vendor', status: 'inactive' },
        ],
        [AMELIO_ORG]: [
          { contact_id: 'a1', contact_name: 'Metro Caterers', company_name: 'Metro Caterers LLP', gst_no: '29AAAFM1234B1Z1', status: 'active' },
          { contact_id: 'a2', contact_name: 'Ravi', pan_no: 'AAAPR1234C', status: 'active' },
        ],
      },
      {
        k1: {
          billing_address: { address: '12 MG Road', city: 'Chennai', zip: '600001' },
          contact_persons: [{ first_name: 'Ravi', email: 'acc@sample.in', mobile: '9000000000', is_primary_contact: true }],
          bank_accounts: [{ beneficiary_name: 'Sample Traders', account_number: BANK.account, routing_number: BANK.ifsc, bank_name: 'HDFC Bank' }],
        },
      },
    );

    const r = await refreshVendorsFromZoho(finance);
    expect(r).toMatchObject({ added: 2, detailed: 1 });
    const metro = (await Vendor.findOne({ gstin: '29AAAFM1234B1Z1' }).lean())!;
    expect(metro).toMatchObject({ legalName: 'Metro Caterers LLP', tradeName: 'Metro Caterers', pan: 'AAAFM1234B', status: 'to_verify', source: 'zoho' });
    expect(metro.zoho).toMatchObject({ kido: { contactId: 'k2', by: 'zoho' }, amelio: { contactId: 'a1', by: 'zoho' } });
    expect(await Vendor.countDocuments({ legalName: 'Old Vendor' })).toBe(0);
    const filled = (await Vendor.findById(waiting._id).lean())!;
    expect(filled).toMatchObject({ city: 'Typed City', address: '12 MG Road', pin: '600001', accountsEmail: 'acc@sample.in', bank: { account: BANK.account, ifsc: BANK.ifsc, bankName: 'HDFC Bank' } });
    expect(filled.zoho?.detailsAt).toBeInstanceOf(Date);
    // Details are read only for vendors bills wait on: one contact call.
    expect(calls.filter((c) => /\/contacts\/k/.test(c))).toEqual(['/books/v3/contacts/k1']);

    // A second refresh adds nothing and keeps the links.
    const again = await refreshVendorsFromZoho(finance);
    expect(again.added).toBe(0);
    expect((await Vendor.findById(metro._id).lean())!.zoho).toMatchObject({ kido: { contactId: 'k2' }, amelio: { contactId: 'a1' } });
  });

  it('sends a verified vendor to a company’s Zoho Books, or links it when Zoho already has it', async () => {
    connectZoho();
    fakeZoho({ [AMELIO_ORG]: [{ contact_id: 'a7', contact_name: 'Metro Caterers LLP', gst_no: '29AAAFM1234B1Z1', status: 'active' }] });
    const fresh = await makeVendor({ legalName: 'Sample Traders Pvt Ltd', gstin: '33ABCDE1234F1Z5', city: 'Chennai', bank: BANK, termsDays: 30 });
    const r = await sendVendorToZoho(finance, String(fresh._id), 'kido');
    expect(r).toEqual({ company: 'kido', contactId: 'new1', alreadyThere: false });
    expect(sent).toHaveLength(1);
    expect(sent[0].org).toBe(KIDO_ORG);
    expect(sent[0].body).toMatchObject({ contact_type: 'vendor', company_name: 'Sample Traders Pvt Ltd', gst_no: '33ABCDE1234F1Z5', gst_treatment: 'business_gst', place_of_contact: 'TN', payment_terms: 30 });
    // Bank details never go to Zoho.
    expect(JSON.stringify(sent[0].body)).not.toContain(BANK.account);
    expect((await Vendor.findById(fresh._id).lean())!.zoho?.kido).toMatchObject({ contactId: 'new1', by: 'app' });
    await expect(sendVendorToZoho(finance, String(fresh._id), 'kido')).rejects.toThrow(/already in/);

    const known = await makeVendor({ legalName: 'Metro Caterers', gstin: '29AAAFM1234B1Z1' });
    expect(await sendVendorToZoho(finance, String(known._id), 'amelio')).toMatchObject({ contactId: 'a7', alreadyThere: true });
    expect(sent).toHaveLength(1);

    const unverified = await makeVendor({ status: 'to_verify' });
    await expect(sendVendorToZoho(finance, String(unverified._id), 'kido')).rejects.toThrow(/Verify the vendor first/);
    await expect(sendVendorToZoho(requester, String(fresh._id), 'amelio')).rejects.toThrow();
  });

  it('fills one vendor from Zoho on request, and explains when it isn’t linked', async () => {
    connectZoho();
    fakeZoho({}, { a9: { billing_address: { city: 'Hyderabad' } } });
    const linked = await makeVendor({ status: 'to_verify', zoho: { amelio: { contactId: 'a9', name: 'X', by: 'zoho' } } });
    expect(await refreshVendorDetailsFromZoho(finance, String(linked._id))).toEqual({ changed: true });
    expect((await Vendor.findById(linked._id).lean())!.city).toBe('Hyderabad');
    const loose = await makeVendor({ status: 'to_verify' });
    await expect(refreshVendorDetailsFromZoho(finance, String(loose._id))).rejects.toThrow(/isn’t linked/);
    await expect(refreshVendorDetailsFromZoho(requester, String(linked._id))).rejects.toThrow();
  });
});
