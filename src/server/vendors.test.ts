import { Vendor } from '@/models/Vendor';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeCategory, makeUser } from '../../tests/factories';
import type { Actor } from './context';
import { addVendorFromBill, listVendors, maskAccount, saveVendor, setVendorStatus, verificationProblems, vendorInput } from './vendors';

const complete = {
  legalName: 'Sharma Electricals',
  gstin: '29abcde1234f1z5',
  bank: { holder: 'Sharma Electricals', account: '1234 5678 9012', ifsc: 'hdfc0001234' },
  tdsRates: [{ categoryId: null, section: '194C' as const, rate: 2 }],
};

describe('vendors service', () => {
  let finance: Actor;
  let requester: Actor;
  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(async () => {
    await resetTestDb();
    finance = actorOf(await makeUser(['finance']));
    requester = actorOf(await makeUser(['requester']));
  });

  it('normalises and validates identifiers', () => {
    const v = vendorInput.parse(complete);
    expect(v.gstin).toBe('29ABCDE1234F1Z5');
    expect(v.bank.account).toBe('123456789012');
    expect(v.bank.ifsc).toBe('HDFC0001234');
    expect(vendorInput.safeParse({ legalName: 'x', gstin: 'BAD' }).success).toBe(false);
    expect(vendorInput.safeParse({ legalName: 'x', pan: 'ABCDE1234F' }).success).toBe(true);
    expect(vendorInput.safeParse({ legalName: 'x', bank: { ifsc: 'HDFC1234567' } }).success).toBe(false);
  });

  it('lists what is missing before verification', () => {
    expect(verificationProblems(vendorInput.parse({ legalName: 'x' }))).toHaveLength(3);
    expect(verificationProblems(vendorInput.parse(complete))).toEqual([]);
  });

  it('only admin or finance can save vendors', async () => {
    await expect(saveVendor(requester, complete)).rejects.toThrow(/access/);
  });

  it('saves a draft, then verifies it', async () => {
    const draft = await saveVendor(finance, { legalName: 'Draft Co' });
    expect(draft.status).toBe('to_verify');
    await expect(saveVendor(finance, { legalName: 'Draft Co' }, { id: String(draft._id), verify: true })).rejects.toThrow(/GSTIN or PAN/);
    const v = await saveVendor(finance, complete, { id: String(draft._id), verify: true });
    expect(v.status).toBe('verified');
    expect(String(v.verifiedBy)).toBe(finance.id);
  });

  it('needs re-verification after bank details change', async () => {
    const v = await saveVendor(finance, complete, { verify: true });
    const changed = await saveVendor(finance, { ...complete, bank: { ...complete.bank, account: '999988887777' } }, { id: String(v._id) });
    expect(changed.status).toBe('to_verify');
  });

  it('refuses a GSTIN used by another vendor', async () => {
    await saveVendor(finance, complete);
    await expect(saveVendor(finance, { ...complete, legalName: 'Other' })).rejects.toThrow(/already has GSTIN/);
  });

  it('checks category ids exist', async () => {
    const cat = await makeCategory();
    await saveVendor(finance, { ...complete, usualCategoryId: String(cat._id) });
    await expect(saveVendor(finance, { ...complete, gstin: '', legalName: 'Y', usualCategoryId: '65a1b2c3d4e5f60718293a4b' })).rejects.toThrow(/categories/);
  });

  it('requesters add vendors for Finance to verify, reusing a matching GSTIN', async () => {
    const a = await addVendorFromBill(requester, { legalName: 'New Co', gstin: '29ABCDE1234F1Z5' });
    expect(a.status).toBe('to_verify');
    const b = await addVendorFromBill(requester, { legalName: 'New Co again', gstin: '29ABCDE1234F1Z5' });
    expect(String(b._id)).toBe(String(a._id));
    expect(await Vendor.countDocuments()).toBe(1);
  });

  it('blocks and filters', async () => {
    const v = await saveVendor(finance, complete, { verify: true });
    await setVendorStatus(finance, String(v._id), 'blocked');
    expect(await listVendors({ status: 'blocked' })).toHaveLength(1);
    expect(await listVendors({ q: 'sharma' })).toHaveLength(1);
    expect(await listVendors({ q: '(' })).toHaveLength(0);
  });

  it('masks accounts', () => {
    expect(maskAccount('123456789012')).toBe('•••• 9012');
    expect(maskAccount('')).toBe('');
  });
});
