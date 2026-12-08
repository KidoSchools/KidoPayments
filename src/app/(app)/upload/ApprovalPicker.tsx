'use client';

import { useCallback, useEffect, useState } from 'react';
import type { EnvelopeUsage } from '@/domain/envelope';
import { Combo } from '@/components/Combo';
import { Confidence } from '@/components/Confidence';
import { FileDrop } from '@/components/FileDrop';
import { UsageBar } from '@/components/UsageBar';
import { ApiError, apiFetch, paiseToInput, rupeesToPaise, uploadFile } from '@/lib/client';
import { formatINR } from '@/lib/money';
import type { Confidence as Level } from '@/domain/types';

type Mode = 'none' | 'email' | 'po';

interface ApprovalSummary {
  id: string;
  kind: 'email' | 'po';
  ref: string;
  amount: number;
  approvedBy: string;
  purpose: string;
  vendorName: string;
  usage: EnvelopeUsage;
}

interface Reading {
  ref: { value: string | null; confidence: Level };
  amount: { value: number | null; confidence: Level };
  approvedBy: { value: string | null; confidence: Level };
  approvedOn: { value: string | null; confidence: Level };
  purpose: { value: string | null; confidence: Level };
  vendorName: { value: string | null; confidence: Level };
}

export function ApprovalPicker({
  mode,
  approvalId,
  billId,
  total,
  overReason,
  onChange,
  onOverReason,
  maxMb,
}: {
  mode: Mode;
  approvalId: string | null;
  billId: string | null;
  total: number;
  overReason: string;
  onChange: (mode: Mode, approvalId: string | null) => void;
  onOverReason: (v: string) => void;
  maxMb: number;
}) {
  const [tab, setTab] = useState<'pick' | 'new'>('pick');
  const [list, setList] = useState<ApprovalSummary[]>([]);
  const kindWord = mode === 'po' ? 'PO' : 'approval';

  const load = useCallback(async () => {
    if (mode === 'none') return;
    const params = new URLSearchParams({ kind: mode, total: String(total) });
    if (billId) params.set('billId', billId);
    setList(await apiFetch<ApprovalSummary[]>(`/api/approvals?${params}`).catch(() => []));
  }, [mode, total, billId]);

  useEffect(() => {
    const t = setTimeout(load, 300);
    return () => clearTimeout(t);
  }, [load]);

  const selected = list.find((a) => a.id === approvalId) ?? null;

  return (
    <div className="stack">
      <div className="radio-cards" role="radiogroup" aria-label="Earlier approval">
        {(
          [
            ['none', 'No earlier approval'],
            ['email', 'Approved by email'],
            ['po', 'Raised on a PO'],
          ] as const
        ).map(([m, label]) => (
          <label key={m} className="radio-card">
            <input type="radio" name="envelope-mode" checked={mode === m} onChange={() => onChange(m, null)} />
            {label}
          </label>
        ))}
      </div>

      {mode !== 'none' && (
        <>
          <div className="tabs" role="tablist">
            <button type="button" role="tab" className="tab" aria-selected={tab === 'pick'} onClick={() => setTab('pick')}>
              Pick an existing {kindWord}
            </button>
            <button type="button" role="tab" className="tab" aria-selected={tab === 'new'} onClick={() => setTab('new')}>
              Attach a new one
            </button>
          </div>

          {tab === 'pick' ? (
            <div className="field">
              <label htmlFor="approval-pick">{mode === 'po' ? 'Purchase order' : 'Email approval'}</label>
              <Combo
                id="approval-pick"
                options={list.map((a) => ({ id: a.id, label: `${a.ref} · ${a.purpose || a.vendorName || a.approvedBy}`, meta: formatINR(a.amount, { decimals: false }) }))}
                value={approvalId}
                onChange={(id) => onChange(mode, id)}
                placeholder={`Search ${mode === 'po' ? 'PO number' : 'approvals'}`}
                emptyText={`No open ${kindWord}s match.`}
                footer={{ label: '+ Attach a new one', onClick: () => setTab('new') }}
              />
            </div>
          ) : (
            <NewApproval
              mode={mode}
              maxMb={maxMb}
              onCreated={async (id) => {
                await load();
                onChange(mode, id);
                setTab('pick');
              }}
            />
          )}

          {selected && (
            <div className="card-soft stack" style={{ gap: 10 }}>
              <div className="row-between small">
                <strong className="strong">{selected.ref}</strong>
                <span>
                  {mode === 'po' ? 'PO amount' : 'Approved'} {formatINR(selected.amount)}
                  {selected.approvedBy ? ` · ${selected.approvedBy}` : ''}
                </span>
              </div>
              <UsageBar usage={selected.usage} />
              {selected.usage.overBy > 0 ? (
                <>
                  <div className="notice notice-warn" role="status">
                    {formatINR(selected.usage.overBy)} over the {mode === 'po' ? 'PO' : 'email-approved'} amount. You can still submit, but this bill will need Level 2 approval.
                  </div>
                  <div className="field">
                    <label htmlFor="over-reason">Why is it over?</label>
                    <textarea id="over-reason" className="textarea" value={overReason} onChange={(e) => onOverReason(e.target.value)} aria-invalid={!overReason || undefined} placeholder="For example: extra work agreed on site" />
                  </div>
                </>
              ) : (
                <div className="notice notice-ok" role="status">
                  {formatINR(selected.usage.left)} left after this bill.
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function NewApproval({ mode, onCreated, maxMb }: { mode: 'email' | 'po'; onCreated: (id: string) => void; maxMb: number }) {
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState<Reading | null>(null);
  const [form, setForm] = useState({ ref: '', amount: '', approvedBy: '', approvedOn: '', purpose: '', vendorName: '' });
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});

  const onFile = async (f: File) => {
    setBusy(true);
    setError('');
    try {
      const up = await uploadFile(f, 'approval');
      setFile({ id: up.id, name: up.name });
      const r = await apiFetch<Reading>('/api/approvals/read', { json: { fileId: up.id } });
      setReading(r);
      setForm({
        ref: r.ref.value ?? '',
        amount: paiseToInput(r.amount.value),
        approvedBy: r.approvedBy.value ?? '',
        approvedOn: r.approvedOn.value ?? '',
        purpose: r.purpose.value ?? '',
        vendorName: r.vendorName.value ?? '',
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setError('');
    setFields({});
    try {
      const created = await apiFetch<{ _id: string }>('/api/approvals', {
        json: {
          kind: mode,
          ref: form.ref,
          amount: rupeesToPaise(form.amount) ?? 0,
          approvedBy: form.approvedBy,
          approvedOn: form.approvedOn || null,
          purpose: form.purpose,
          vendorName: form.vendorName,
          fileIds: file ? [file.id] : [],
        },
      });
      onCreated(created._id);
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError) setFields(e.fields);
    }
  };

  const conf = (k: keyof Reading) => (reading && reading[k].value != null ? <Confidence level={reading[k].confidence} /> : null);
  const input = (k: keyof typeof form, label: string, opts: { type?: string; full?: boolean; mode?: 'decimal' } = {}) => (
    <div className={`field${opts.full ? ' full' : ''}`}>
      <label htmlFor={`ap-${k}`}>
        {label} {k in (reading ?? {}) ? conf(k as keyof Reading) : null}
      </label>
      <input id={`ap-${k}`} className="input" type={opts.type ?? 'text'} inputMode={opts.mode} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} aria-invalid={Boolean(fields[k]) || undefined} />
      {fields[k] && <span className="field-error">{fields[k]}</span>}
    </div>
  );

  return (
    <div className="stack">
      {!file ? (
        <FileDrop
          accept={mode === 'po' ? '.pdf,.eml,.msg,image/*' : '.eml,.msg,.pdf'}
          onFile={onFile}
          busy={busy}
          maxMb={maxMb}
          title={mode === 'po' ? 'Attach the PO' : 'Attach the approval email'}
          hint={mode === 'po' ? 'PDF, email or photo' : 'Saved email (.eml or .msg) or PDF'}
        />
      ) : (
        <div className="file-row">
          📎 {file.name}
          <button type="button" className="btn-link" style={{ marginLeft: 'auto' }} onClick={() => (setFile(null), setReading(null))}>
            Remove
          </button>
        </div>
      )}
      {busy && <p className="muted small">Reading the {mode === 'po' ? 'PO' : 'email'}…</p>}
      {file && !busy && (
        <div className="fields-grid">
          {mode === 'po' && input('ref', 'PO number')}
          {input('amount', mode === 'po' ? 'PO amount (₹)' : 'Approved amount (₹)', { mode: 'decimal' })}
          {input('approvedBy', mode === 'po' ? 'Raised by' : 'Approved by')}
          {mode === 'email' && input('approvedOn', 'Approved on', { type: 'date' })}
          {mode === 'po' && input('vendorName', 'Vendor')}
          {input('purpose', 'Purpose', { full: true })}
        </div>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {file && !busy && (
        <button type="button" className="btn btn-secondary" style={{ alignSelf: 'flex-start' }} onClick={save}>
          Save and use this {mode === 'po' ? 'PO' : 'approval'}
        </button>
      )}
    </div>
  );
}
