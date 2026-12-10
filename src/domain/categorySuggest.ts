import type { Confidence } from './types';

export type SuggestionSource = 'history' | 'ai' | 'vendor' | 'bill';

export interface CategorySuggestion {
  categoryId: string;
  confidence: Confidence;
  source: SuggestionSource;
}

/** A past bill of this vendor whose category is known to be right. */
export interface PastExample {
  categoryId: string;
  /** Paid in the app (Finance signed it off) rather than imported from a spreadsheet. */
  confirmed: boolean;
  /** Days between that bill and this one. */
  ageDays: number;
}

export interface HistoryVote {
  categoryId: string;
  /** Weighted share of the vendor's recent bills in this category, 0–1. */
  share: number;
  /** How many past bills were counted. */
  count: number;
  /** null when the vendor's bills are too mixed to suggest from. */
  confidence: Confidence | null;
}

/** How many recent bills of a vendor are counted. */
export const HISTORY_WINDOW = 30;

/** Weight of one past bill: Finance-confirmed bills count double, and weight halves each year. */
export const exampleWeight = (e: Pick<PastExample, 'confirmed' | 'ageDays'>) => (e.confirmed ? 2 : 1) * 0.5 ** (Math.max(0, e.ageDays) / 365);

/**
 * How this vendor's past bills were categorised. Strong (high) when there are at least
 * 3 bills and 80% of the weight is in one category; medium at 60%; otherwise no vote.
 */
export function voteHistory(examples: PastExample[], validIds: Set<string>): HistoryVote | null {
  const recent = examples
    .filter((e) => validIds.has(e.categoryId))
    .sort((a, b) => a.ageDays - b.ageDays)
    .slice(0, HISTORY_WINDOW);
  if (recent.length === 0) return null;
  const totals = new Map<string, number>();
  let sum = 0;
  for (const e of recent) {
    const w = exampleWeight(e);
    totals.set(e.categoryId, (totals.get(e.categoryId) ?? 0) + w);
    sum += w;
  }
  const [categoryId, top] = [...totals.entries()].sort((a, b) => b[1] - a[1])[0];
  const share = sum > 0 ? top / sum : 0;
  const confidence: Confidence | null = recent.length >= 3 && share >= 0.8 ? 'high' : share >= 0.6 ? 'medium' : null;
  return { categoryId, share, count: recent.length, confidence };
}

/**
 * Picks the category to suggest, strongest signal first:
 * 1. the vendor's history, when it clearly points one way;
 * 2. the AI's pick, which has seen the items, the category descriptions, this vendor's
 *    history and similar past bills;
 * 3. the vendor's history when it only leans one way;
 * 4. the vendor's usual category set by the admin;
 * 5. the bill reader's own guess.
 * Low-confidence results are dropped: nothing is suggested.
 */
export function suggestCategory(input: {
  history: HistoryVote | null;
  fromModel?: { categoryId: string; confidence: Confidence } | null;
  vendorUsualCategoryId: string | null;
  fromBill: { categoryId: string; confidence: Confidence } | null;
  /** Categories that may be suggested (active ones). */
  validIds: Set<string>;
}): CategorySuggestion | null {
  const { history, validIds } = input;
  const ok = (id: string | null | undefined): id is string => Boolean(id && validIds.has(id));
  if (history?.confidence === 'high' && ok(history.categoryId)) return { categoryId: history.categoryId, confidence: 'high', source: 'history' };

  const model = input.fromModel;
  if (model && ok(model.categoryId) && model.confidence !== 'low') {
    const backed = model.categoryId === history?.categoryId || model.categoryId === input.vendorUsualCategoryId;
    return { categoryId: model.categoryId, confidence: backed ? 'high' : model.confidence, source: 'ai' };
  }
  if (history?.confidence === 'medium' && ok(history.categoryId)) return { categoryId: history.categoryId, confidence: 'medium', source: 'history' };

  if (ok(input.vendorUsualCategoryId)) {
    const agrees = input.fromBill?.categoryId === input.vendorUsualCategoryId;
    return { categoryId: input.vendorUsualCategoryId, confidence: agrees ? 'high' : 'medium', source: 'vendor' };
  }
  if (input.fromBill && ok(input.fromBill.categoryId) && input.fromBill.confidence !== 'low') {
    return { categoryId: input.fromBill.categoryId, confidence: input.fromBill.confidence, source: 'bill' };
  }
  return null;
}
