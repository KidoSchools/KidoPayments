import { blanksOnly, findZohoVendor, indexZohoVendors, panOfGstin, vendorPatchFromZoho, zohoContactBody, type ZohoVendor } from './zohoVendors';

const z = (contactId: string, name: string, over: Partial<ZohoVendor> = {}): ZohoVendor => ({ contactId, name, companyName: '', gstin: '', pan: '', active: true, ...over });

describe('findZohoVendor', () => {
  const index = indexZohoVendors([
    z('1', 'Sri Sai Traders Private Limited', { gstin: '33AAAAA1111A1Z5' }),
    z('2', 'Brightline Facility Services (TN)', { gstin: '33BBBBB2222B1Z5' }),
    z('3', 'Brightline Facility Services (KA)', { gstin: '29BBBBB2222B1Z5' }),
    z('4', 'Metro Electricals', { companyName: 'Metro Electricals Pvt Ltd' }),
    z('5', 'Old Vendor', { active: false }),
    z('6', 'Sun Caterers'),
    z('7', 'Sun Caterers'),
  ]);

  it('matches on GSTIN first', () => {
    expect(findZohoVendor(index, { legalName: 'Some other name', gstin: '33AAAAA1111A1Z5' })).toEqual({ contactId: '1', name: 'Sri Sai Traders Private Limited', by: 'gstin' });
  });

  it('matches on PAN when the GSTIN is from another state, picking by name when the PAN is shared', () => {
    expect(findZohoVendor(index, { legalName: 'Sri Sai Traders', gstin: '29AAAAA1111A1Z5' })).toMatchObject({ contactId: '1', by: 'pan' });
    expect(findZohoVendor(index, { legalName: 'Brightline Facility Services (KA)', gstin: '27BBBBB2222B1Z5' })).toMatchObject({ contactId: '3', by: 'pan' });
    // Shared PAN and no name match: not linked rather than guessed.
    expect(findZohoVendor(index, { legalName: 'Brightline', gstin: '27BBBBB2222B1Z5' })).toBeNull();
  });

  it('matches on name, ignoring company-form words, and on the Zoho company name', () => {
    expect(findZohoVendor(index, { legalName: 'M/s. SRI SAI TRADERS PVT. LTD.' })).toMatchObject({ contactId: '1', by: 'name' });
    expect(findZohoVendor(index, { legalName: 'Metro Electricals Private Limited' })).toMatchObject({ contactId: '4', by: 'name' });
  });

  it('ignores inactive Zoho vendors and names shared by two vendors', () => {
    expect(findZohoVendor(index, { legalName: 'Old Vendor' })).toBeNull();
    expect(findZohoVendor(index, { legalName: 'Sun Caterers' })).toBeNull();
    expect(findZohoVendor(index, { legalName: 'Not In Zoho' })).toBeNull();
  });

  it('reads the PAN inside a GSTIN', () => {
    expect(panOfGstin('33AAAAA1111A1Z5')).toBe('AAAAA1111A');
    expect(panOfGstin('')).toBe('');
  });
});

describe('vendor details from Zoho Books', () => {
  const contact = {
    contact_name: 'Sample Traders',
    company_name: 'Sample Traders Pvt Ltd',
    gst_no: '33abcde1234f1z5',
    gst_treatment: 'business_gst',
    pan_no: '',
    payment_terms: 30,
    billing_address: { address: '12 MG Road', street2: 'Anna Nagar', city: 'Chennai', state: 'Tamil Nadu', zip: '600040' },
    contact_persons: [
      { first_name: 'Devi', last_name: 'S', mobile: '9000000001', is_primary_contact: false },
      { first_name: 'Ravi', last_name: 'Kumar', email: 'Accounts@Sample.in', mobile: '9000000000', designation: 'Accounts', is_primary_contact: true },
    ],
    bank_accounts: [{ beneficiary_name: 'Sample Traders', account_number: '50100012345678', routing_number: 'hdfc0000001', bank_name: 'HDFC Bank', is_primary: true }],
  };

  it('maps a Zoho vendor to the onboarding fields', () => {
    expect(vendorPatchFromZoho(contact)).toEqual({
      legalName: 'Sample Traders Pvt Ltd',
      tradeName: 'Sample Traders',
      gstin: '33ABCDE1234F1Z5',
      gstRegistered: true,
      nameAsPerGst: 'Sample Traders Pvt Ltd',
      pan: 'ABCDE1234F',
      address: '12 MG Road, Anna Nagar',
      city: 'Chennai',
      state: 'Tamil Nadu',
      pin: '600040',
      contactName: 'Ravi Kumar',
      designation: 'Accounts',
      phone: '9000000000',
      altContact: 'Devi S · 9000000001',
      accountsEmail: 'accounts@sample.in',
      termsDays: 30,
      'bank.account': '50100012345678',
      'bank.ifsc': 'HDFC0000001',
      'bank.holder': 'Sample Traders',
      'bank.bankName': 'HDFC Bank',
    });
  });

  it('skips masked or incomplete bank accounts', () => {
    const masked = vendorPatchFromZoho({ ...contact, bank_accounts: [{ account_number: 'XXXXXX5678', routing_number: 'HDFC0000001' }] });
    expect(masked['bank.account']).toBeUndefined();
    const noIfsc = vendorPatchFromZoho({ ...contact, bank_accounts: [{ account_number: '50100012345678', routing_number: '' }] });
    expect(noIfsc['bank.account']).toBeUndefined();
    expect(vendorPatchFromZoho({ contact_name: 'Unregistered', gst_treatment: 'business_none' })).toEqual({ legalName: 'Unregistered', gstRegistered: false });
  });

  it('only fills fields that are empty, and bank details all together', () => {
    const patch = vendorPatchFromZoho(contact);
    const existing = { legalName: 'Sample Traders (typed)', city: '', phone: '9111111111', msme: false, bank: { account: '', ifsc: '', holder: 'Typed Holder' } };
    const out = blanksOnly(existing, patch);
    expect(out.legalName).toBeUndefined();
    expect(out.phone).toBeUndefined();
    expect(out.city).toBe('Chennai');
    expect(out['bank.account']).toBe('50100012345678');
    expect(out['bank.holder']).toBeUndefined();
    // Bank details already entered here are never replaced.
    const keep = blanksOnly({ bank: { account: '11112222333', ifsc: 'ICIC0000001' } }, patch);
    expect(keep['bank.account']).toBeUndefined();
    expect(keep['bank.ifsc']).toBeUndefined();
  });
});

describe('a vendor sent to Zoho Books', () => {
  const v = {
    legalName: 'Sample Traders Pvt Ltd',
    tradeName: 'Sample Traders',
    gstin: '33abcde1234f1z5',
    address: '12 MG Road',
    city: 'Chennai',
    state: 'Tamil Nadu',
    pin: '600001',
    contactName: 'Ravi Kumar S',
    designation: 'Accounts',
    phone: '9000000000',
    accountsEmail: 'acc@sample.in',
    termsDays: 30,
    bank: { holder: 'Sample Traders', account: '50100012345678', ifsc: 'hdfc0000001', bankName: 'HDFC Bank' },
  };
  const tn = (g: string) => (g.startsWith('33') ? 'TN' : null);

  it('builds the Zoho vendor with GST, place of contact, address and contact person', () => {
    expect(zohoContactBody(v, tn)).toEqual({
      contact_name: 'Sample Traders',
      company_name: 'Sample Traders Pvt Ltd',
      contact_type: 'vendor',
      gst_treatment: 'business_gst',
      gst_no: '33ABCDE1234F1Z5',
      place_of_contact: 'TN',
      pan_no: 'ABCDE1234F',
      payment_terms: 30,
      billing_address: { address: '12 MG Road', city: 'Chennai', state: 'Tamil Nadu', zip: '600001', country: 'India' },
      contact_persons: [{ first_name: 'Ravi', last_name: 'Kumar S', email: 'acc@sample.in', mobile: '9000000000', designation: 'Accounts', is_primary_contact: true }],
    });
  });

  it('marks a vendor without GST as unregistered, and leaves out what isn’t known', () => {
    expect(zohoContactBody({ legalName: 'Ravi', pan: 'AAAPR1234C', gstRegistered: false }, tn)).toEqual({
      contact_name: 'Ravi',
      company_name: 'Ravi',
      contact_type: 'vendor',
      gst_treatment: 'business_none',
      pan_no: 'AAAPR1234C',
    });
  });
});
