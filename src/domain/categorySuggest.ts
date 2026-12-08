import type { Confidence } from './types';

export interface CategorySuggestion {
  categoryId: string;
  confidence: Confidence;
  source: 'history' | 'vendor' | 'bill';
}

/**
 * Suggests a cost category for a bill from, in order of strength:
 * 1. how this vendor's earlier bills were finally categorised by Finance,
 * 2. the vendor's usual category set by the admin,
 * 3. what was read from the bill itself (AI suggestion).
 * Low-confidence results are dropped: nothing is suggested.
 */
export function suggestCategory(input: {
  /** Final categories of this vendor's earlier bills (most recent first). */
  history: string[];
  vendorUsualCategoryId: string | null;
  fromBill: { categoryId: string; confidence: Confidence } | null;
  /** Categories that may be suggested (active ones). */
  validIds: Set<string>;
}): CategorySuggestion | null {
  const { history, validIds } = input;
  const recent = history.filter((id) => validIds.has(id)).slice(0, 20);
  if (recent.length > 0) {
    const counts = new Map<string, number>();
    for (const id of recent) counts.set(id, (counts.get(id) ?? 0) + 1);
    const [topId, topCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const share = topCount / recent.length;
    if (recent.length >= 3 && share >= 0.8) return { categoryId: topId, confidence: 'high', source: 'history' };
    if (share >= 0.6) return { categoryId: topId, confidence: 'medium', source: 'history' };
  }
  if (input.vendorUsualCategoryId && validIds.has(input.vendorUsualCategoryId)) {
    const agrees = input.fromBill?.categoryId === input.vendorUsualCategoryId;
    return { categoryId: input.vendorUsualCategoryId, confidence: agrees ? 'high' : 'medium', source: 'vendor' };
  }
  if (input.fromBill && validIds.has(input.fromBill.categoryId) && input.fromBill.confidence !== 'low') {
    return { categoryId: input.fromBill.categoryId, confidence: input.fromBill.confidence, source: 'bill' };
  }
  return null;
}
