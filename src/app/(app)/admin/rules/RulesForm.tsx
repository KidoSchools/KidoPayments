'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useToast } from '@/components/Toast';
import type { ApprovalRules } from '@/domain/workflow';
import { apiFetch, paiseToInput, rupeesToPaise } from '@/lib/client';
import { formatINR } from '@/lib/money';

const TOGGLES: { key: Exclude<keyof ApprovalRules, 'l2Limit'>; label: string; hint: string }[] = [
  { key: 'l2WhenOverEnvelope', label: 'Send to Level 2 when a bill goes over its email approval or PO', hint: 'The approval or PO amount is the budget; bills that take it over need a second look.' },
  { key: 'l2WhenTotalEdited', label: 'Send to Level 2 when the requester changed the bill total', hint: 'From what was read off the bill.' },
  { key: 'highlightEdits', label: 'Highlight values the requester changed', hint: 'Approvers see edited fields in blue, with what was read.' },
  { key: 'blockDuplicates', label: 'Stop duplicate bills', hint: 'Same vendor and invoice number as a bill already submitted.' },
];

export function RulesForm({ rules }: { rules: ApprovalRules }) {
  const router = useRouter();
  const toast = useToast();
  const [limit, setLimit] = useState(paiseToInput(rules.l2Limit));
  const [r, setR] = useState(rules);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const limitPaise = rupeesToPaise(limit);

  const save = async () => {
    if (limitPaise == null) {
      setError('Enter the Level 2 limit.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/settings', { method: 'PUT', json: { rules: { ...r, l2Limit: limitPaise } } });
      toast({ text: 'Approval rules saved. They apply to bills submitted from now on.' });
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-labelledby="rules-h">
      <h2 id="rules-h" className="card-title">
        Approval Rules
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Every bill goes to the requester’s Level 1 approver. These rules decide when it also needs Level 2.
      </p>
      <div className="field" style={{ maxWidth: 320 }}>
        <label htmlFor="r-limit">Level 2 needed for bills above (₹)</label>
        <input id="r-limit" className="input" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
        <span className="field-hint">{limitPaise != null ? `Bills over ${formatINR(limitPaise)} need Level 2.` : ' '}</span>
      </div>
      <div className="stack" style={{ gap: 12 }}>
        {TOGGLES.map((t) => (
          <label key={t.key} className="check" style={{ alignItems: 'flex-start' }}>
            <input type="checkbox" checked={r[t.key]} onChange={(e) => setR({ ...r, [t.key]: e.target.checked })} />
            <span>
              {t.label}
              <br />
              <span className="small muted">{t.hint}</span>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <div className="notice notice-warn" role="alert">
          {error}
        </div>
      )}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
          Save rules
        </button>
      </div>
    </section>
  );
}
