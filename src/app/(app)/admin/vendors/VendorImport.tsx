'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { ImportErrors, type RowError } from '@/components/ImportErrors';
import { useToast } from '@/components/Toast';
import { apiFetch } from '@/lib/client';
import { csvDataUrl, VENDORS_TEMPLATE } from '@/lib/csvTemplates';

interface Result {
  added: number;
  updated: number;
  reverify: number;
  errors: RowError[];
}

/** Bulk-adds or updates vendors from a CSV. */
export function VendorImport() {
  const router = useRouter();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rowErrors, setRowErrors] = useState<RowError[]>([]);
  const [open, setOpen] = useState(false);

  const upload = async (file: File) => {
    setBusy(true);
    setError('');
    setRowErrors([]);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch<Result>('/api/vendors/import', { body: form });
      if (res.errors.length) {
        setRowErrors(res.errors);
        return;
      }
      toast({
        text: `Imported: ${res.added} added, ${res.updated} updated${res.reverify ? `, ${res.reverify} sent back for verification` : ''}`,
      });
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="vendor-import">
          <Icon name="upload" size={16} /> Import vendors from a CSV
        </button>
      </div>
      {open && (
        <div id="vendor-import" className="card card-soft stack">
          <p className="small" style={{ margin: 0 }}>
            Only <strong>legal_name</strong> is required. Rows are matched to existing vendors by GSTIN, then PAN, then name; blank cells keep what’s saved.
            New vendors wait for verification, and a verified vendor whose bank details change goes back for verification. Before saving in Excel, format
            the bank account column as Text so long numbers aren’t shortened.{' '}
            <a href={csvDataUrl(VENDORS_TEMPLATE)} download="vendors-template.csv">
              Download the template
            </a>
          </p>
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => fileRef.current?.click()}>
              {busy ? 'Importing…' : 'Choose CSV file'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
                e.target.value = '';
              }}
            />
          </div>
          {error && (
            <div className="notice notice-warn" role="alert">
              {error}
            </div>
          )}
          <ImportErrors errors={rowErrors} title="Nothing was imported. Fix these rows and try again:" />
        </div>
      )}
    </div>
  );
}
