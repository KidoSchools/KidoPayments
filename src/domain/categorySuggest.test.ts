import { suggestCategory } from './categorySuggest';

const validIds = new Set(['capex', 'repairs', 'housekeeping', 'food']);

describe('suggestCategory', () => {
  it('is confident when the vendor’s bills were consistently categorised', () => {
    expect(
      suggestCategory({ history: ['capex', 'capex', 'capex'], vendorUsualCategoryId: null, fromBill: null, validIds }),
    ).toEqual({ categoryId: 'capex', confidence: 'high', source: 'history' });
  });

  it('is only medium when history is mixed', () => {
    expect(
      suggestCategory({
        history: ['repairs', 'repairs', 'housekeeping'],
        vendorUsualCategoryId: null,
        fromBill: null,
        validIds,
      }),
    ).toEqual({ categoryId: 'repairs', confidence: 'medium', source: 'history' });
  });

  it('uses the vendor’s usual category, high when the bill agrees', () => {
    expect(
      suggestCategory({
        history: [],
        vendorUsualCategoryId: 'food',
        fromBill: { categoryId: 'food', confidence: 'medium' },
        validIds,
      }),
    ).toMatchObject({ categoryId: 'food', confidence: 'high', source: 'vendor' });
    expect(
      suggestCategory({ history: [], vendorUsualCategoryId: 'food', fromBill: null, validIds })?.confidence,
    ).toBe('medium');
  });

  it('falls back to what was read from the bill', () => {
    expect(
      suggestCategory({
        history: [],
        vendorUsualCategoryId: null,
        fromBill: { categoryId: 'repairs', confidence: 'high' },
        validIds,
      }),
    ).toEqual({ categoryId: 'repairs', confidence: 'high', source: 'bill' });
  });

  it('suggests nothing when confidence is low or the category is not valid', () => {
    expect(
      suggestCategory({
        history: [],
        vendorUsualCategoryId: 'archived',
        fromBill: { categoryId: 'repairs', confidence: 'low' },
        validIds,
      }),
    ).toBeNull();
    expect(
      suggestCategory({ history: ['a', 'b', 'c'], vendorUsualCategoryId: null, fromBill: null, validIds }),
    ).toBeNull();
  });
});
