import { bankFileRows, centreLabel, paymentDetail, PAYMENT_DETAIL_MAX } from './bankFile';

describe('bank file', () => {
  const settings = { ifscPrefix: 'UTIB', accounts: { kido: '920020051155613', amelio: '924020025760623' } };
  const runDate = new Date(Date.UTC(2026, 11, 7));

  it('matches the Axis template row, with no header', () => {
    const rows = bankFileRows(
      runDate,
      [{ company: 'amelio', net: 149_319_00, holder: ' Sakthi  Electronics ', account: '99998846200516', ifsc: 'hdfc0001587', detail: 'Corporate - Rent for Nov 26 - As per Agreement' }],
      settings,
    );
    expect(rows).toEqual([['N', 149319, runDate, 'Sakthi Electronics', '99998846200516', 'Corporate - Rent for Nov 26 - As per Agreement', '', '924020025760623', '0712202601', 'HDFC0001587', 11]]);
  });

  it('marks Axis vendors as within the bank, rounds to whole rupees and numbers the rows', () => {
    const rows = bankFileRows(
      runDate,
      [
        { company: 'kido', net: 1_000_49, holder: 'A', account: '1', ifsc: 'UTIB0005928', detail: 'x' },
        { company: 'kido', net: 1_000_50, holder: 'B', account: '2', ifsc: 'ICIC0000001', detail: 'y' },
      ],
      settings,
    );
    expect(rows.map((r) => [r[0], r[1], r[7], r[8], r[10]])).toEqual([
      ['I', 1000, '920020051155613', '0712202601', 10],
      ['N', 1001, '920020051155613', '0712202602', 11],
    ]);
  });

  it('writes the payment detail as centre - category for month - note, within 100 characters', () => {
    expect(paymentDetail({ centre: 'Corporate', category: 'Rent', invoiceDate: new Date(Date.UTC(2026, 10, 3)), note: 'As per Agreement. Paid late.' })).toBe('Corporate - Rent for Nov 26 - As per Agreement');
    expect(paymentDetail({ centre: 'WTC Brigade', category: 'Housekeeping', invoiceNo: 'INV/77' })).toBe('WTC Brigade - Housekeeping - Inv INV/77');
    expect(paymentDetail({ centre: '', category: 'Rent' })).toBe('Rent');
    const long = paymentDetail({ centre: 'Corporate', category: 'Rent', note: 'x'.repeat(200) });
    expect(long.length).toBe(PAYMENT_DETAIL_MAX);
  });

  it('shows head offices as Corporate and split bills as Multiple', () => {
    expect(centreLabel([{ name: 'Kido Corporate', type: 'head_office' }])).toBe('Corporate');
    expect(centreLabel([{ name: 'Whitefield', type: 'centre' }])).toBe('Whitefield');
    expect(centreLabel([{ name: 'A' }, { name: 'B' }])).toBe('Multiple');
    expect(centreLabel([])).toBe('');
  });
});
