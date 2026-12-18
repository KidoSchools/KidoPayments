import { describe, expect, it } from 'vitest';
import {
  baseShares,
  gstRateOf,
  paymentFromZohoBill,
  tdsTaxFor,
  zohoBillBody,
  type BillForZoho,
  type ZohoSetup,
} from './zohoBills';

const setup: ZohoSetup = {
  accounts: [
    { id: 'acc-stat', name: 'Printing and Stationery' },
    { id: 'acc-rm', name: 'Repairs & Maintenance' },
  ],
  taxes: [
    { id: 'gst18', name: 'GST18', percentage: 18, igst: false },
    { id: 'igst18', name: 'IGST18', percentage: 18, igst: true },
    { id: 'gst5', name: 'GST5', percentage: 5, igst: false },
  ],
  tdsTaxes: [
    {
      id: 'tds-c1',
      name: 'Payment of contractors HUF/Indiv',
      percentage: 1,
      specificType: 'contract_payments_individual_or_huf',
    },
    {
      id: 'tds-c2',
      name: 'Payment of contractors for Others',
      percentage: 2,
      specificType: 'payment_contractors_and_professionals',
    },
    {
      id: 'tds-ldc',
      name: 'TDS Section 393 - LDC Professional 5%',
      percentage: 5,
      specificType: 'professional_fees',
    },
    { id: 'tds-j10', name: 'Professional Fees', percentage: 10, specificType: 'professional_fees' },
    { id: 'tds-j2', name: 'Technical Fees (2%)', percentage: 2, specificType: 'technical_services' },
  ],
  locations: [
    { id: 'loc-tn', name: 'TamilNadu Branch', stateCode: 'TN' },
    { id: 'loc-ka', name: 'Karnataka Branch', stateCode: 'KA' },
  ],
  tagOptions: [
    { tagId: 'tag-retail', optionId: 'opt-wtc', name: 'WTC Brigade' },
    { tagId: 'tag-onsite', optionId: 'opt-cisco', name: 'CISCO' },
    { tagId: 'tag-corp', optionId: 'opt-corp', name: 'Corporate' },
  ],
};

const bill = (over: Partial<BillForZoho> = {}): BillForZoho => ({
  number: 'KB-2026-0001',
  invoiceNo: 'ST/77',
  invoiceDate: new Date('2026-12-01T00:00:00+05:30'),
  dueDate: new Date('2026-12-31T00:00:00+05:30'),
  billedTo: 'amelio',
  billedToGstin: '33AAACA1234B1Z5',
  vendorState: 'TN',
  amounts: { base: 10_000_00, cgst: 900_00, sgst: 900_00, igst: 0, total: 11_800_00 },
  tdsSection: '194C',
  tdsRate: 2,
  vendor: { contactId: 'v1', gstin: '33ABCDE1234F1Z5', gstRegistered: true },
  category: { name: 'Stationery', zohoAccount: 'Printing and Stationery', otherZohoNames: [] },
  rows: [{ name: 'WTC Brigade', zohoName: '', company: 'amelio', amount: 11_800_00 }],
  ...over,
});

describe('a bill booked in Zoho Books', () => {
  it('books an in-state bill to the Bill To branch with GST, TDS and the centre’s tag', () => {
    const r = zohoBillBody(bill(), setup);
    expect(r).toEqual({
      ok: true,
      lines: 1,
      body: {
        vendor_id: 'v1',
        bill_number: 'ST/77',
        reference_number: 'KB-2026-0001',
        location_id: 'loc-tn',
        source_of_supply: 'TN',
        destination_of_supply: 'TN',
        gst_treatment: 'business_gst',
        gst_no: '33ABCDE1234F1Z5',
        is_inclusive_tax: false,
        date: '2026-12-01',
        due_date: '2026-12-31',
        notes: 'Kido Payments KB-2026-0001',
        line_items: [
          {
            account_id: 'acc-stat',
            description: 'KB-2026-0001',
            rate: 10000,
            quantity: 1,
            location_id: 'loc-tn',
            tags: [{ tag_id: 'tag-retail', tag_option_id: 'opt-wtc' }],
            tax_id: 'gst18',
            tds_tax_id: 'tds-c2',
          },
        ],
      },
    });
  });

  it('uses IGST out of state, splits the base across centres and books the other company’s centres to Corporate', () => {
    const r = zohoBillBody(
      bill({
        vendorState: 'KA',
        vendor: { contactId: 'v1', gstin: '29ABCDE1234F1Z5', gstRegistered: true },
        amounts: { base: 10_000_00, cgst: 0, sgst: 0, igst: 1_800_00, total: 11_800_00 },
        rows: [
          { name: 'WTC Brigade', zohoName: '', company: 'amelio', amount: 5_900_00 },
          { name: 'Cisco Bangalore', zohoName: 'CISCO', company: 'kido', amount: 5_900_00 },
        ],
      }),
      setup,
    );
    if (!r.ok) throw new Error(r.missing.join());
    const lines = r.body.line_items as {
      rate: number;
      tax_id: string;
      tags: { tag_option_id: string }[];
      description: string;
    }[];
    expect(r.body).toMatchObject({
      source_of_supply: 'KA',
      destination_of_supply: 'TN',
      location_id: 'loc-tn',
    });
    expect(lines.map((l) => [l.rate, l.tax_id, l.tags[0].tag_option_id, l.description])).toEqual([
      [5000, 'igst18', 'opt-wtc', 'WTC Brigade (KB-2026-0001)'],
      [5000, 'igst18', 'opt-corp', 'Cisco Bangalore (KB-2026-0001)'],
    ]);
  });

  it('finds the account by the category’s other Zoho names, and sends no tax for an unregistered vendor', () => {
    const r = zohoBillBody(
      bill({
        vendor: { contactId: 'v1', gstin: '', gstRegistered: false },
        amounts: { base: 5_000_00, cgst: 0, sgst: 0, igst: 0, total: 5_000_00 },
        category: {
          name: 'Repairs',
          zohoAccount: 'Repairs and Maint.',
          otherZohoNames: ['Repairs and Maintenance'],
        },
        tdsSection: 'none',
        tdsRate: 0,
      }),
      setup,
    );
    if (!r.ok) throw new Error(r.missing.join());
    expect(r.body.gst_treatment).toBe('business_none');
    expect(r.body).not.toHaveProperty('gst_no');
    expect(r.body.line_items).toEqual([expect.not.objectContaining({ tax_id: expect.anything() })]);
    expect((r.body.line_items as { account_id: string; tds_tax_id?: string }[])[0]).toMatchObject({
      account_id: 'acc-rm',
    });
    expect((r.body.line_items as object[])[0]).not.toHaveProperty('tds_tax_id');
  });

  it('lists everything Zoho is missing at once', () => {
    const r = zohoBillBody(
      bill({
        billedToGstin: '36AAACA1234B1Z5',
        vendor: { contactId: null, gstin: '33ABCDE1234F1Z5', gstRegistered: true },
        amounts: { base: 10_000_00, cgst: 1_400_00, sgst: 1_400_00, igst: 0, total: 12_800_00 },
        category: { name: 'Legal Fees', zohoAccount: 'Legal Fees', otherZohoNames: [] },
        rows: [{ name: 'Hitech City', zohoName: '', company: 'amelio', amount: 12_800_00 }],
        tdsSection: '194J',
        tdsRate: 7,
      }),
      setup,
    );
    expect(r).toEqual({
      ok: false,
      missing: [
        'The vendor',
        'A branch in Telangana',
        'The account “Legal Fees”',
        'The reporting tag option “Hitech City”',
        'The tax GST28',
        'A TDS tax for 194J at 7%',
      ],
    });
  });
});

describe('Zoho booking helpers', () => {
  it('rounds the charged GST to a standard rate', () => {
    expect(gstRateOf(10_000_00, 1_800_00)).toBe(18);
    expect(gstRateOf(847_46, 152_54)).toBe(18);
    expect(gstRateOf(10_000_00, 0)).toBe(0);
    expect(gstRateOf(10_000_00, 500_00)).toBe(5);
  });

  it('picks the TDS tax by section and rate, ordinary before lower-deduction', () => {
    expect(tdsTaxFor(setup, '194C', 1)?.id).toBe('tds-c1');
    expect(tdsTaxFor(setup, '194J', 10)?.id).toBe('tds-j10');
    expect(tdsTaxFor(setup, '194J', 2)?.id).toBe('tds-j2');
    expect(tdsTaxFor(setup, '194J', 5)?.id).toBe('tds-ldc');
    expect(tdsTaxFor(setup, 'none', 0)).toBeNull();
  });

  it('splits the base in proportion, keeping every paisa', () => {
    expect(baseShares(10_000_00, [{ amount: 1 }, { amount: 1 }, { amount: 1 }])).toEqual([
      3_333_33, 3_333_33, 3_333_34,
    ]);
    expect(baseShares(9_000_00, [{ amount: 6_000_00 }, { amount: 4_620_00 }]).reduce((a, b) => a + b)).toBe(
      9_000_00,
    );
  });

  it('reads the UTR from a fully paid Zoho bill', () => {
    expect(
      paymentFromZohoBill({
        balance: 0,
        payments: [{ reference_number: ' UTIB123456 ', date: '2026-12-24' }],
      }),
    ).toEqual({
      paid: true,
      utr: 'UTIB123456',
      paidOn: new Date('2026-12-24T00:00:00+05:30'),
    });
    expect(paymentFromZohoBill({ balance: 500, payments: [{ reference_number: 'X' }] })).toEqual({
      paid: false,
      partly: true,
    });
    expect(paymentFromZohoBill({ balance: 11800, payments: [] })).toEqual({ paid: false, partly: false });
  });
});
