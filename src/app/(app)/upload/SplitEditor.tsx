'use client';

import { allocateSplit } from '@/domain/billMath';
import { Combo } from '@/components/Combo';
import { Icon } from '@/components/Icon';
import { paiseToInput, rupeesToPaise } from '@/lib/client';
import { formatINR } from '@/lib/money';
import type { Option } from '@/lib/viewTypes';

export type SplitMethod = 'single' | 'equal' | 'pct' | 'amount';
export interface SplitRowState {
  costCentreId: string | null;
  pct: string;
  amount: string;
}

/** "Charge the full bill to" one centre, or split it equally / by percentage / by amount. */
export function SplitEditor({
  centres,
  total,
  method,
  rows,
  onChange,
}: {
  centres: Option[];
  total: number;
  method: SplitMethod;
  rows: SplitRowState[];
  onChange: (method: SplitMethod, rows: SplitRowState[]) => void;
}) {
  const splitting = method !== 'single';
  const setRow = (i: number, patch: Partial<SplitRowState>) => onChange(method, rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const filled = rows.filter((r) => r.costCentreId);
  const result =
    method === 'single'
      ? null
      : allocateSplit(
          total,
          method,
          filled.map((r) => ({ costCentreId: r.costCentreId!, pct: Number.parseFloat(r.pct) || 0, amount: rupeesToPaise(r.amount) ?? 0 })),
        );
  const usedIds = new Set(rows.map((r) => r.costCentreId).filter(Boolean));

  return (
    <div className="stack">
      {!splitting ? (
        <div className="field">
          <label htmlFor="centre-single">Charge the full bill to</label>
          <Combo id="centre-single" options={centres} value={rows[0]?.costCentreId ?? null} onChange={(id) => onChange('single', [{ costCentreId: id, pct: '100', amount: '' }])} placeholder="Pick a cost centre" />
        </div>
      ) : (
        <>
          <div className="radio-cards" role="radiogroup" aria-label="How to split">
            {(
              [
                ['equal', 'Split equally'],
                ['pct', 'Percentage'],
                ['amount', 'Amount (₹)'],
              ] as const
            ).map(([m, label]) => (
              <label key={m} className="radio-card">
                <input type="radio" name="split-method" checked={method === m} onChange={() => onChange(m, rows)} />
                {label}
              </label>
            ))}
          </div>
          {rows.map((r, i) => (
            <div key={i} className="row" style={{ alignItems: 'flex-end', flexWrap: 'nowrap' }}>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor={`centre-${i}`}>Cost centre {i + 1}</label>
                <Combo
                  id={`centre-${i}`}
                  options={centres.filter((c) => c.id === r.costCentreId || !usedIds.has(c.id))}
                  value={r.costCentreId}
                  onChange={(id) => setRow(i, { costCentreId: id })}
                  placeholder="Pick a cost centre"
                />
              </div>
              {method === 'pct' && (
                <div className="field" style={{ width: 96 }}>
                  <label htmlFor={`pct-${i}`}>%</label>
                  <input id={`pct-${i}`} className="input num" inputMode="decimal" value={r.pct} onChange={(e) => setRow(i, { pct: e.target.value })} />
                </div>
              )}
              {method === 'amount' && (
                <div className="field" style={{ width: 140 }}>
                  <label htmlFor={`amt-${i}`}>Amount (₹)</label>
                  <input id={`amt-${i}`} className="input num" inputMode="decimal" value={r.amount} onChange={(e) => setRow(i, { amount: e.target.value })} />
                </div>
              )}
              {method === 'equal' && result && (
                <span className="num small" style={{ paddingBottom: 12, minWidth: 100, textAlign: 'right' }}>
                  {formatINR(result.rows.find((x) => x.costCentreId === r.costCentreId)?.amount ?? 0)}
                </span>
              )}
              <button type="button" className="icon-btn" aria-label={`Remove cost centre ${i + 1}`} disabled={rows.length <= 2} onClick={() => onChange(method, rows.filter((_, j) => j !== i))} style={{ marginBottom: 6 }}>
                <Icon name="trash" size={18} />
              </button>
            </div>
          ))}
          <button type="button" className="btn-link" style={{ alignSelf: 'flex-start' }} onClick={() => onChange(method, [...rows, { costCentreId: null, pct: '', amount: '' }])}>
            + Add another cost centre
          </button>
          {result && <SplitStatus total={total} allocated={result.allocated} pctTotal={result.pctTotal} ok={result.ok} method={method} />}
        </>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={splitting}
          onChange={(e) => {
            if (e.target.checked) {
              const first = rows[0] ?? { costCentreId: null, pct: '', amount: '' };
              onChange('equal', [first, { costCentreId: null, pct: '', amount: '' }]);
            } else {
              onChange('single', [rows[0] ?? { costCentreId: null, pct: '100', amount: '' }]);
            }
          }}
        />
        Split across cost centres
      </label>
    </div>
  );
}

function SplitStatus({ total, allocated, pctTotal, ok, method }: { total: number; allocated: number; pctTotal: number; ok: boolean; method: SplitMethod }) {
  const left = total - allocated;
  const leftPct = Math.round((100 - pctTotal) * 100) / 100;
  let message: string;
  let tone: string;
  if (ok) {
    message = 'Adds up to the bill total';
    tone = 'notice-ok';
  } else if ((method === 'pct' ? leftPct : left) < 0) {
    message = method === 'pct' ? `Over by ${-leftPct}%` : `Over by ${formatINR(-left)}`;
    tone = 'notice-warn';
  } else {
    message = method === 'pct' ? `Allocate ${leftPct}% more to submit` : `Allocate ${formatINR(left)} (${total ? Math.round((left / total) * 10000) / 100 : 0}%) more to submit`;
    tone = 'notice-warn';
  }
  return (
    <div className={`notice ${tone}`} role="status">
      <span>
        Allocated {formatINR(allocated)} of {formatINR(total)} · {message}
      </span>
    </div>
  );
}

export const splitFromBill = (split: { method: SplitMethod; rows: { costCentreId: string; pct?: number; amount?: number }[] } | undefined, baseCentreId: string | null): { method: SplitMethod; rows: SplitRowState[] } => {
  if (!split || split.rows.length === 0) return { method: 'single', rows: [{ costCentreId: baseCentreId, pct: '100', amount: '' }] };
  return {
    method: split.method,
    rows: split.rows.map((r) => ({ costCentreId: r.costCentreId, pct: r.pct != null ? String(r.pct) : '', amount: r.amount != null ? paiseToInput(r.amount) : '' })),
  };
};
