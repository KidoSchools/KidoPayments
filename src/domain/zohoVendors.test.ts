import { findZohoVendor, indexZohoVendors, panOfGstin, type ZohoVendor } from './zohoVendors';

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
