'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { L2_REASON_TEXT, type L2Reason } from '@/domain/workflow';
import { apiFetch } from '@/lib/client';
import type { Option } from '@/lib/viewTypes';
import { Combo } from './Combo';
import { Dialog } from './Dialog';
import { useToast } from './Toast';

type Decision = 'approve' | 'send_back' | 'reject';

const REASONS: Record<Decision, string[]> = {
  send_back: ['Wrong amount', 'Wrong GSTIN or vendor', 'Missing documents', 'Wrong cost centre', 'Wrong category', 'Bill is unclear'],
  reject: ['Not a Kido expense', 'Duplicate bill', 'Not approved', 'Vendor not allowed'],
  approve: ['Checked the quotes', 'Within budget', 'Agreed with the centre head'],
};

/** Reject / Send back / Approve, with the comment dialog the design asks for. */
export function DecisionPanel({
  billId,
  number,
  level,
  needsL2,
  l2Reasons,
  categories,
  categoryId,
  nextHref,
}: {
  billId: string;
  number: string;
  level: 1 | 2;
  needsL2: boolean;
  l2Reasons: string[];
  categories: Option[];
  categoryId: string | null;
  /** Where to go after deciding, e.g. the next bill in the queue. */
  nextHref?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [category, setCategory] = useState<string | null>(categoryId);
  const [open, setOpen] = useState<Decision | null>(null);
  const [comment, setComment] = useState('');
  const [chips, setChips] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const toL2 = level === 1 && needsL2;

  const send = async (decision: Decision) => {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/bills/${billId}/decision`, { json: { decision, comment, reasons: chips, categoryId: category } });
      const what = decision === 'approve' ? (toL2 ? 'sent to Level 2' : 'approved and sent to Finance') : decision === 'reject' ? 'rejected' : 'sent back';
      toast({ text: `${number} ${what}` });
      setOpen(null);
      if (nextHref) router.push(nextHref);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const start = (d: Decision) => {
    setComment('');
    setChips([]);
    setError('');
    if (d === 'approve' && !toL2) void send('approve');
    else setOpen(d);
  };

  const needsText = open === 'send_back' || open === 'reject' || (open === 'approve' && toL2);
  const ready = !needsText || comment.trim() || chips.length > 0;
  const titles: Record<Decision, string> = {
    approve: 'Note For The Level 2 Approver',
    send_back: 'Send Back To The Requester',
    reject: 'Reject This Bill',
  };

  return (
    <section className="card" aria-labelledby="decision-h">
      <h2 id="decision-h" className="card-title">
        Your Decision
      </h2>
      <div className="field">
        <label htmlFor="decision-category">Cost category</label>
        <Combo id="decision-category" options={categories} value={category} onChange={setCategory} />
        {category !== categoryId && <span className="edited-note">You changed the category. It’s saved with your decision.</span>}
      </div>
      {toL2 && (
        <div className="notice notice-info">
          This bill also needs Level 2 approval: {l2Reasons.map((r) => L2_REASON_TEXT[r as L2Reason] ?? r).join(', ')}.
        </div>
      )}
      {error && !open && <div className="notice notice-warn">{error}</div>}
      <div className="row">
        <button type="button" className="btn btn-danger" onClick={() => start('reject')} disabled={busy}>
          Reject
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => start('send_back')} disabled={busy}>
          Send back
        </button>
        <button type="button" className="btn btn-primary" onClick={() => start('approve')} disabled={busy}>
          {toL2 ? 'Approve & send to Level 2' : 'Approve & send to Finance'}
        </button>
      </div>

      {open && (
        <Dialog
          title={titles[open]}
          onClose={() => setOpen(null)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setOpen(null)}>
                Cancel
              </button>
              <button type="button" className={`btn ${open === 'reject' ? 'btn-danger' : 'btn-primary'}`} disabled={!ready || busy} onClick={() => send(open)}>
                {open === 'approve' ? 'Approve & send to Level 2' : open === 'reject' ? 'Reject bill' : 'Send back'}
              </button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0 }}>
            {open === 'approve' ? 'Tell the Level 2 approver what you checked.' : open === 'reject' ? 'Rejected bills can’t be resubmitted. Say why.' : 'Say what to fix, so the requester can resubmit.'}
          </p>
          <div className="chips" role="group" aria-label="Common reasons">
            {REASONS[open].map((r) => (
              <button key={r} type="button" className="chip" aria-pressed={chips.includes(r)} onClick={() => setChips(chips.includes(r) ? chips.filter((c) => c !== r) : [...chips, r])}>
                {r}
              </button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="decision-comment">Comment</label>
            <textarea id="decision-comment" className="textarea" value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>
          {error && <div className="notice notice-warn">{error}</div>}
        </Dialog>
      )}
    </section>
  );
}
