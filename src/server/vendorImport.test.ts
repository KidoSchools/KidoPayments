import { Vendor } from '@/models/Vendor';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeCategory, makeUser, makeVendor } from '../../tests/factories';
import type { Actor } from './context';
import { importVendorsCsv } from './vendors';

const HEAD = 'legal_name,gstin,pan,entity_type,accounts_email,bank_holder,bank_account,bank_ifsc,terms_days,usual_category,msme,tds_section,tds_rate';

describe('vendor import', () => {
  let finance: Actor;
  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(async () => {
    await resetTestDb();
    finance = actorOf(await makeUser(['finance']));
  });

  it('adds new vendors for Finance to verify', async () => {
    const rm = await makeCategory({ code: 'RM', name: 'Repairs' });
    const csv = `${HEAD}\nSharma Electricals,29abcde1234f1z5,ABCDE1234F,Proprietorship,Accounts@Sharma.in,Sharma Electricals,1234 5678 9012,hdfc0001234,30,rm,yes,194C,2%\nKitchen Co,,,,,,,,,,,,\n`;
    expect(await importVendorsCsv(finance, csv)).toEqual({ added: 2, updated: 0, reverify: 0, errors: [] });
    const v = await Vendor.findOne({ gstin: '29ABCDE1234F1Z5' }).lean();
    expect(v).toMatchObject({
      legalName: 'Sharma Electricals',
      pan: 'ABCDE1234F',
      entityType: 'individual',
      accountsEmail: 'accounts@sharma.in',
      bank: { holder: 'Sharma Electricals', account: '123456789012', ifsc: 'HDFC0001234' },
      termsDays: 30,
      msme: true,
      status: 'to_verify',
    });
    expect(String(v?.usualCategoryId)).toBe(String(rm._id));
    expect(v?.tdsRates).toEqual([{ categoryId: null, section: '194C', rate: 2 }]);
  });

  it('updates existing vendors matched by GSTIN, PAN or name, keeping what blank cells leave out', async () => {
    const byGstin = await makeVendor({ legalName: 'Old Name', gstin: '29ABCDE1234F1Z5', phone: '999', status: 'verified' });
    const byPan = await makeVendor({ legalName: 'Pan Co', pan: 'PQRST6789K' });
    const byName = await makeVendor({ legalName: 'Sri Sai Traders Pvt Ltd' });
    const csv = `legal_name,gstin,pan,phone,terms_days\nNew Name,29ABCDE1234F1Z5,,,\nPan Company,,PQRST6789K,,45\nSRI SAI TRADERS PRIVATE LIMITED,,,80001,\n`;
    expect(await importVendorsCsv(finance, csv)).toMatchObject({ added: 0, updated: 3, reverify: 0 });
    expect(await Vendor.findById(byGstin._id).lean()).toMatchObject({ legalName: 'New Name', phone: '999', status: 'verified' });
    expect((await Vendor.findById(byPan._id).lean())?.termsDays).toBe(45);
    expect((await Vendor.findById(byName._id).lean())?.phone).toBe('80001');
    expect(await Vendor.countDocuments()).toBe(3);
  });

  it('sends a verified vendor back for verification when its bank details change', async () => {
    const v = await makeVendor({ legalName: 'Sharma', gstin: '29ABCDE1234F1Z5', bank: { holder: 'Sharma', account: '111111111111', ifsc: 'HDFC0001234' } });
    const same = `legal_name,gstin,bank_account\nSharma,29ABCDE1234F1Z5,111111111111\n`;
    expect((await importVendorsCsv(finance, same)).reverify).toBe(0);
    const changed = `legal_name,gstin,bank_account\nSharma,29ABCDE1234F1Z5,222222222222\n`;
    expect((await importVendorsCsv(finance, changed)).reverify).toBe(1);
    expect(await Vendor.findById(v._id).lean()).toMatchObject({ status: 'to_verify', bank: { account: '222222222222' } });
  });

  it('saves nothing when any row has a problem, and says what to fix', async () => {
    const csv =
      `${HEAD}\nGood Co,,,,,,,,,,,,\n` +
      'Bad Co,BADGSTIN,,robot,not-an-email,,1.23457E+11,,ten,NOPE,maybe,194Z,\n' +
      'Good Co,,,,,,,,,,,,\n';
    const r = await importVendorsCsv(finance, csv);
    expect(r.added).toBe(0);
    expect(r.errors.map((e) => e.row)).toEqual([3, 4]);
    const msg = r.errors[0].message;
    for (const part of ['company, firm or individual', 'Format that column as Text', 'number of days', 'No active category matches “NOPE”', 'yes or no', '194Z', 'GSTIN']) {
      expect(msg).toContain(part);
    }
    expect(r.errors[1].message).toMatch(/more than once/);
    expect(await Vendor.countDocuments()).toBe(0);
  });

  it('is for Finance and admins only, and needs a legal_name column', async () => {
    await expect(importVendorsCsv(actorOf(await makeUser(['requester'])), 'legal_name\nX')).rejects.toThrow(/access/);
    await expect(importVendorsCsv(finance, 'name_of_vendor\nX')).rejects.toThrow(/legal_name/);
  });
});
