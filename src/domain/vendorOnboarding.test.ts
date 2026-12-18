import { entityOfBusiness, hasBankDetails, onboardingMissing } from './vendorOnboarding';

const complete = {
  legalName: 'Sample Traders Pvt Ltd',
  businessType: 'pvt_ltd',
  natureOfSupply: 'Housekeeping supplies',
  address: '12 MG Road',
  city: 'Chennai',
  state: 'Tamil Nadu',
  pin: '600001',
  contactName: 'R. Kumar',
  designation: 'Accounts',
  phone: '9000000000',
  accountsEmail: 'accounts@sample.in',
  altContact: 'S. Devi 9000000001',
  pan: 'ABCDE1234F',
  nameAsPerPan: 'SAMPLE TRADERS PRIVATE LIMITED',
  gstRegistered: true,
  gstin: '33ABCDE1234F1Z5',
  nameAsPerGst: 'SAMPLE TRADERS PRIVATE LIMITED',
  gstState: 'Tamil Nadu',
  bank: { bankName: 'HDFC Bank', holder: 'Sample Traders', account: '50100012345678', ifsc: 'HDFC0000001', branch: 'Anna Nagar', branchAddress: 'Chennai' },
  paymentTermsType: 'monthly',
  termsDays: 30,
  billingNameAddress: 'Kido Education, Chennai',
  documents: [{ kind: 'pan' }, { kind: 'gst' }, { kind: 'cheque' }],
};

describe('vendor onboarding form', () => {
  it('maps the type of vendor to the entity used for TDS', () => {
    expect(entityOfBusiness('proprietor')).toBe('individual');
    expect(entityOfBusiness('individual')).toBe('individual');
    expect(entityOfBusiness('partnership')).toBe('firm');
    expect(entityOfBusiness('llp')).toBe('firm');
    expect(entityOfBusiness('pvt_ltd')).toBe('company');
    expect(entityOfBusiness('other')).toBeNull();
    expect(entityOfBusiness(null)).toBeNull();
  });

  it('finds nothing missing on a complete form', () => {
    expect(onboardingMissing(complete)).toEqual([]);
  });

  it('lists the required items still empty, in form order', () => {
    expect(onboardingMissing({ legalName: 'New Vendor' })).toEqual([
      'Type of vendor', 'Nature of services / goods', 'Business address', 'City', 'State', 'PIN code',
      'Contact person', 'Designation', 'Mobile number', 'Email address', 'Alternate contact', 'PAN', 'Name as per PAN',
      'GST registered (yes / no)', 'Bank name', 'Account holder name', 'Account number', 'IFSC', 'Branch name', 'Branch address',
      'Payment terms', 'Credit period (days)', 'Billing name & address', 'PAN card (attachment)', 'Cancelled cheque (attachment)',
    ]);
  });

  it('asks for GST details and certificate only from GST-registered vendors', () => {
    const unregistered = { ...complete, gstRegistered: false, gstin: '', nameAsPerGst: '', gstState: '', documents: [{ kind: 'pan' }, { kind: 'cheque' }] };
    expect(onboardingMissing(unregistered)).toEqual([]);
    expect(onboardingMissing({ ...complete, gstin: '', documents: [{ kind: 'pan' }, { kind: 'cheque' }] })).toEqual(['GSTIN', 'GST certificate (attachment)']);
    // A GSTIN on the vendor answers the question even if nobody ticked it.
    expect(onboardingMissing({ ...complete, gstRegistered: null })).toEqual([]);
  });

  it('says whether the bank file has what it needs', () => {
    expect(hasBankDetails(complete)).toBe(true);
    expect(hasBankDetails({ bank: { account: '50100012345678', ifsc: '' } })).toBe(false);
    expect(hasBankDetails({})).toBe(false);
  });
});
