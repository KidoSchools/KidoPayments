import { billToStateWarning, centresOutside, outsideMessage } from './billedTo';
import { companyOfCentreCode, parseCompany } from './types';

describe('billed to', () => {
  it('reads the company from the Bill To name', () => {
    expect(parseCompany('KID-O EDUCATION PRIVATE LIMITED')).toBe('kido');
    expect(parseCompany('Kido Schools')).toBe('kido');
    expect(parseCompany('Amelio Early Education Pvt Ltd')).toBe('amelio');
    expect(parseCompany('A')).toBe('amelio');
    expect(parseCompany('Some Other Ltd')).toBeNull();
    expect(parseCompany('')).toBeNull();
    expect(companyOfCentreCode('K-03')).toBe('kido');
    expect(companyOfCentreCode('A-24')).toBe('amelio');
    expect(companyOfCentreCode('')).toBeNull();
  });

  it('lists the cost centres that belong to the other company', () => {
    const centres = [
      { name: 'WTC Brigade', company: 'kido' },
      { name: 'Siruseri', company: 'amelio' },
      { name: 'Unknown', company: null },
    ];
    expect(centresOutside('amelio', centres)).toEqual(['WTC Brigade']);
    expect(centresOutside('kido', centres)).toEqual(['Siruseri']);
    expect(centresOutside(null, centres)).toEqual([]);
  });

  it('explains that other-company parts go to Corporate', () => {
    expect(outsideMessage('amelio', ['WTC Brigade'])).toBe(
      'WTC Brigade is a Kid-O cost centre, but the bill is billed to Amelio Early Education. In Zoho Books, that part will be booked to Amelio’s Corporate.',
    );
    expect(outsideMessage('kido', ['Siruseri', 'GAR', 'MEPZ'])).toMatch(/^Siruseri, GAR and MEPZ are Amelio cost centres, .* those parts will be booked to Kid-O’s Corporate\.$/);
  });

  it('warns when the Bill To address is in another state than its GSTIN', () => {
    expect(billToStateWarning('33AAACK1234M1Z5', 'KA')).toMatch(/registered in Tamil Nadu/);
    expect(billToStateWarning('33AAACK1234M1Z5', 'TN')).toBeNull();
    expect(billToStateWarning('', 'KA')).toBeNull();
    expect(billToStateWarning('33AAACK1234M1Z5', null)).toBeNull();
  });
});
