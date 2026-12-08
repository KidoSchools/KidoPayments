'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { useToast } from '@/components/Toast';
import { apiFetch } from '@/lib/client';

export function WithdrawButton({ billId, number }: { billId: string; number: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const withdraw = async () => {
    try {
      await apiFetch(`/api/bills/${billId}/withdraw`, { json: { reason } });
      toast({ text: `${number} is back in your drafts` });
      router.push(`/upload?id=${billId}`);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
        Withdraw
      </button>
      {open && (
        <Dialog
          title="Withdraw This Bill?"
          onClose={() => setOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>
                Keep it in approval
              </button>
              <button type="button" className="btn btn-primary" onClick={withdraw}>
                Withdraw
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>It goes back to your drafts. You can change it and submit it again.</p>
          <div className="field">
            <label htmlFor="withdraw-reason">Reason (optional)</label>
            <textarea id="withdraw-reason" className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          {error && <div className="notice notice-warn">{error}</div>}
        </Dialog>
      )}
    </>
  );
}
