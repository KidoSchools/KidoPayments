'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { useToast } from '@/components/Toast';
import { COMPANY_SHORT } from '@/domain/billedTo';
import type { Company } from '@/domain/types';
import { apiFetch } from '@/lib/client';
import { formatDateTime } from '@/lib/dates';

interface Result {
  added: number;
  detailed: number;
  companies: { company: Company; inZoho: number; found: number; notFound: number }[];
}

/**
 * Reads vendors from Zoho Books: links the ones here, adds the ones that aren't, and fills empty
 * details for vendors that bills are waiting on.
 */
export function ZohoRefresh({ connected, checkedAt }: { connected: boolean; checkedAt: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch<Result>('/api/vendors/zoho-refresh', { method: 'POST' });
      const parts = [
        r.added ? `${r.added} new vendors added` : '',
        r.detailed ? `${r.detailed} filled in from Zoho` : '',
        ...r.companies.map((c) => `${COMPANY_SHORT[c.company]}: ${c.found} linked${c.notFound ? `, ${c.notFound} not in Zoho` : ''}`),
      ].filter(Boolean);
      toast({ text: `Vendors refreshed from Zoho. ${parts.join(' · ')}` });
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 4, alignItems: 'flex-end' }}>
      <button type="button" className="btn btn-secondary" onClick={refresh} disabled={busy || !connected} title={connected ? undefined : 'Zoho Books isn’t connected yet'}>
        <Icon name="refresh" size={18} /> {busy ? 'Refreshing…' : 'Refresh vendors from Zoho'}
      </button>
      <span className="small muted">{connected ? (checkedAt ? `Last refreshed ${formatDateTime(checkedAt)}` : 'Not refreshed yet') : 'Zoho Books isn’t connected'}</span>
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
