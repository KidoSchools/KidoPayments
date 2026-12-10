import { exampleWeight, suggestCategory, voteHistory, type PastExample } from './categorySuggest';
import { vendorNameKey } from './vendorName';

const validIds = new Set(['capex', 'repairs', 'housekeeping', 'food']);
const past = (categoryId: string, ageDays = 30, confirmed = false): PastExample => ({ categoryId, ageDays, confirmed });

describe('voteHistory', () => {
  it('is confident when the vendor’s bills were consistently categorised', () => {
    expect(voteHistory([past('capex'), past('capex'), past('capex')], validIds)).toMatchObject({ categoryId: 'capex', confidence: 'high', count: 3 });
  });

  it('is only medium when history leans one way, and silent when mixed', () => {
    expect(voteHistory([past('repairs'), past('repairs'), past('housekeeping')], validIds)?.confidence).toBe('medium');
    expect(voteHistory([past('repairs'), past('food'), past('housekeeping')], validIds)?.confidence).toBeNull();
  });

  it('needs three bills to be confident', () => {
    expect(voteHistory([past('food'), past('food')], validIds)?.confidence).toBe('medium');
  });

  it('weighs Finance-confirmed and recent bills more than old imported ones', () => {
    expect(exampleWeight({ confirmed: true, ageDays: 0 })).toBe(2);
    expect(exampleWeight({ confirmed: false, ageDays: 365 })).toBeCloseTo(0.5);
    const oldImports = [past('housekeeping', 400), past('housekeeping', 420), past('housekeeping', 430)];
    // Two recent corrections already outweigh three year-old imported bills…
    expect(voteHistory([past('repairs', 10, true), past('repairs', 20, true), ...oldImports], validIds)).toMatchObject({ categoryId: 'repairs', confidence: 'medium' });
    // …and a third makes the suggestion confident.
    expect(voteHistory([past('repairs', 5, true), past('repairs', 10, true), past('repairs', 20, true), ...oldImports], validIds)).toMatchObject({
      categoryId: 'repairs',
      confidence: 'high',
    });
  });

  it('ignores archived categories and counts only the most recent 30 bills', () => {
    expect(voteHistory([past('archived'), past('archived')], validIds)).toBeNull();
    const old = Array.from({ length: 40 }, (_, i) => past('food', 100 + i));
    const recent = Array.from({ length: 30 }, (_, i) => past('repairs', i));
    expect(voteHistory([...old, ...recent], validIds)).toMatchObject({ categoryId: 'repairs', share: 1, count: 30 });
  });
});

describe('suggestCategory', () => {
  const base = { history: null, fromModel: null, vendorUsualCategoryId: null, fromBill: null, validIds };
  const vote = (categoryId: string, confidence: 'high' | 'medium' | null) => ({ categoryId, share: 0.9, count: 5, confidence });

  it('trusts strong vendor history over everything else', () => {
    expect(suggestCategory({ ...base, history: vote('capex', 'high'), fromModel: { categoryId: 'food', confidence: 'high' } })).toEqual({
      categoryId: 'capex',
      confidence: 'high',
      source: 'history',
    });
  });

  it('uses the AI pick next, high when the vendor’s history or usual category backs it', () => {
    expect(suggestCategory({ ...base, fromModel: { categoryId: 'repairs', confidence: 'medium' } })).toEqual({ categoryId: 'repairs', confidence: 'medium', source: 'ai' });
    expect(suggestCategory({ ...base, history: vote('repairs', 'medium'), fromModel: { categoryId: 'repairs', confidence: 'medium' } })?.confidence).toBe('high');
    expect(suggestCategory({ ...base, vendorUsualCategoryId: 'food', fromModel: { categoryId: 'food', confidence: 'medium' } })?.confidence).toBe('high');
  });

  it('falls back to leaning history when the AI is unsure', () => {
    expect(suggestCategory({ ...base, history: vote('repairs', 'medium'), fromModel: { categoryId: 'food', confidence: 'low' } })).toEqual({
      categoryId: 'repairs',
      confidence: 'medium',
      source: 'history',
    });
  });

  it('uses the vendor’s usual category, high when the bill agrees', () => {
    expect(suggestCategory({ ...base, vendorUsualCategoryId: 'food', fromBill: { categoryId: 'food', confidence: 'medium' } })).toMatchObject({
      categoryId: 'food',
      confidence: 'high',
      source: 'vendor',
    });
    expect(suggestCategory({ ...base, vendorUsualCategoryId: 'food' })?.confidence).toBe('medium');
  });

  it('falls back to what was read from the bill', () => {
    expect(suggestCategory({ ...base, fromBill: { categoryId: 'repairs', confidence: 'high' } })).toEqual({ categoryId: 'repairs', confidence: 'high', source: 'bill' });
  });

  it('suggests nothing when confidence is low or the category is not valid', () => {
    expect(suggestCategory({ ...base, vendorUsualCategoryId: 'archived', fromBill: { categoryId: 'repairs', confidence: 'low' } })).toBeNull();
    expect(suggestCategory({ ...base, history: vote('a', 'high'), fromModel: { categoryId: 'b', confidence: 'high' } })).toBeNull();
    expect(suggestCategory({ ...base, history: vote('food', null) })).toBeNull();
  });
});

describe('vendorNameKey', () => {
  it('matches the same vendor written different ways', () => {
    expect(vendorNameKey('M/s. Sri Sai Traders Pvt. Ltd.')).toBe('sri sai traders');
    expect(vendorNameKey('SRI SAI TRADERS PRIVATE LIMITED')).toBe('sri sai traders');
    expect(vendorNameKey('Brown & Co')).toBe('brown and');
  });

  it('keeps distinct names apart and never returns an empty key for a real name', () => {
    expect(vendorNameKey('Sai Enterprises')).not.toBe(vendorNameKey('Sai Traders'));
    expect(vendorNameKey('The Company Ltd')).toBe('the company ltd');
    expect(vendorNameKey(null)).toBe('');
  });
});
