'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useToast } from '@/components/Toast';
import { apiFetch } from '@/lib/client';

/** On a rejected bill: open the same bill again to correct it, or start a new bill copied from it. */
export function RejectedActions({ billId, number, reopen, copy }: { billId: string; number: string; reopen: boolean; copy: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const act = async (action: 'reopen' | 'copy') => {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch<{ _id: string; number: string }>(`/api/bills/${billId}/${action}`, { method: 'POST' });
      toast({ text: action === 'reopen' ? `${number} is open again. Correct it and resubmit.` : `New draft ${r.number} copied from ${number}` });
      router.push(`/upload?id=${r._id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      {reopen && (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act('reopen')}>
          Open again to correct
        </button>
      )}
      {copy && (
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => act('copy')}>
          Copy to a new bill
        </button>
      )}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
