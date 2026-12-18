import { allocateSplit } from '@/domain/billMath';
import type { SplitMethod } from '@/domain/types';
import { toId } from '@/models/common';

export interface SplitInput {
  method: SplitMethod | 'single';
  rows: { costCentreId: string; pct?: number; amount?: number }[];
}

/** The cost-centre rows saved on a bill, allocated from its total. */
export function buildSplit(total: number, split: SplitInput) {
  return split.method === 'single'
    ? { method: 'single', rows: split.rows.slice(0, 1).map((r) => ({ costCentreId: toId(r.costCentreId), pct: 100, amount: total })) }
    : {
        method: split.method,
        rows: allocateSplit(total, split.method, split.rows).rows.map((r) => ({ costCentreId: toId(r.costCentreId), pct: r.pct, amount: r.amount })),
      };
}
