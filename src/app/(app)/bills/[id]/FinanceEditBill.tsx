'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Icon } from '@/components/Icon';
import { useToast } from '@/components/Toast';
import { COMPANIES, COMPANY_LABELS, type Company } from '@/domain/types';
import { ApiError, apiFetch } from '@/lib/client';
import { formatINR, toPaise, toRupees } from '@/lib/money';
import type { BillJson, Option } from '@/lib/viewTypes';

const rupees = (p: number | null | undefined) => (p == null ? '' : String(toRupees(p)));

/**
 * Finance corrects an approved bill before paying it (also while it waits for vendor
 * verification): invoice, amounts, category, Billed To and cost centres, with a reason.
 */
export function FinanceEditBill({ bill, categories, centres }: { bill: BillJson; categories: Option[]; centres: Option[] }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const a = bill.amounts;
  const [f, setF] = useState({
    invoiceNo: bill.invoiceNo ?? '',
    invoiceDate: bill.invoiceDate?.slice(0, 10) ?? '',
    base: rupees(a?.base),
    cgst: rupees(a?.cgst),
    sgst: rupees(a?.sgst),
    igst: rupees(a?.igst),
    total: rupees(a?.total),
    categoryId: bill.categoryId ?? '',
    billedTo: (bill.billedTo ?? '') as Company | '',
    reason: '',
  });
  const [rows, setRows] = useState<{ costCentreId: string; amount: string }[]>(
    (bill.split?.rows ?? []).map((r) => ({ costCentreId: r.costCentreId, amount: rupees(r.amount ?? 0) })),
  );
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const total = toPaise(f.total) ?? 0;
  const allocated = rows.reduce((t, r) => t + (toPaise(r.amount) ?? 0), 0);
  const single = rows.length === 1;

  const save = async () => {
    setBusy(true);
    setError('');
    setFields({});
    try {
      await apiFetch(`/api/bills/${bill._id}/finance-edit`, {
        json: {
          invoiceNo: f.invoiceNo,
          invoiceDate: f.invoiceDate,
          amounts: { base: toPaise(f.base) ?? 0, cgst: toPaise(f.cgst) ?? 0, sgst: toPaise(f.sgst) ?? 0, igst: toPaise(f.igst) ?? 0, total },
          categoryId: f.categoryId,
          billedTo: f.billedTo || undefined,
          split: single
            ? { method: 'single', rows: [{ costCentreId: rows[0].costCentreId }] }
            : { method: 'amount', rows: rows.map((r) => ({ costCentreId: r.costCentreId, amount: toPaise(r.amount) ?? 0 })) },
          reason: f.reason,
        },
      });
      toast({ text: `${bill.number} updated` });
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError) setFields(e.fields);
    } finally {
      setBusy(false);
    }
  };

  const money = (k: 'base' | 'cgst' | 'sgst' | 'igst' | 'total', label: string) => (
    <div className="field">
      <label htmlFor={`fe-${k}`}>{label}</label>
      <input id={`fe-${k}`} className="input num" inputMode="decimal" value={f[k]} onChange={set(k)} aria-invalid={Boolean(fields[`amounts.${k}`])} />
    </div>
  );

  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
        <Icon name="settings" size={16} /> Edit bill
      </button>
      {open && (
        <Dialog
          wide
          title={`Edit ${bill.number}`}
          onClose={() => setOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
                Save changes
              </button>
            </>
          }
        >
          <div className="stack">
            <div className="fields-grid">
              <div className="field">
                <label htmlFor="fe-inv">Invoice no.</label>
                <input id="fe-inv" className="input" value={f.invoiceNo} onChange={set('invoiceNo')} />
              </div>
              <div className="field">
                <label htmlFor="fe-date">Invoice date</label>
                <input id="fe-date" className="input" type="date" value={f.invoiceDate} onChange={set('invoiceDate')} />
              </div>
            </div>
            <div className="fields-grid-3">
              {money('base', 'Base ₹')}
              {money('cgst', 'CGST ₹')}
              {money('sgst', 'SGST ₹')}
            </div>
            <div className="fields-grid-3">
              {money('igst', 'IGST ₹')}
              {money('total', 'Total ₹')}
            </div>
            <div className="fields-grid">
              <div className="field">
                <label htmlFor="fe-cat">Cost category</label>
                <select id="fe-cat" className="select" value={f.categoryId} onChange={set('categoryId')}>
                  {!f.categoryId && <option value="">Pick…</option>}
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="fe-billed">Billed to</label>
                <select id="fe-billed" className="select" value={f.billedTo} onChange={set('billedTo')}>
                  {!f.billedTo && <option value="">Pick…</option>}
                  {COMPANIES.map((c) => (
                    <option key={c} value={c}>
                      {COMPANY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <fieldset className="stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
              <legend className="small strong">Cost centres</legend>
              {rows.map((r, i) => (
                <div key={i} className="row" style={{ alignItems: 'flex-end' }}>
                  <select className="select" aria-label={`Cost centre ${i + 1}`} value={r.costCentreId} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, costCentreId: e.target.value } : x)))} style={{ flex: '2 1 220px' }}>
                    {centres.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  {!single && (
                    <input className="input num" aria-label={`Amount for cost centre ${i + 1}, rupees`} inputMode="decimal" value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} style={{ flex: '0 1 140px' }} />
                  )}
                  {rows.length > 1 && (
                    <button type="button" className="icon-btn" aria-label={`Remove cost centre ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                      <Icon name="trash" size={16} />
                    </button>
                  )}
                </div>
              ))}
              <div className="row-between">
                <button type="button" className="btn-link" onClick={() => setRows([...rows, { costCentreId: centres[0]?.id ?? '', amount: '0' }])}>
                  + Split across another centre
                </button>
                {!single && <span className={`small ${allocated === total ? 'muted' : 'field-error'}`}>Allocated {formatINR(allocated)} of {formatINR(total)}</span>}
              </div>
            </fieldset>
            <div className="field">
              <label htmlFor="fe-reason">What changed, and why</label>
              <textarea id="fe-reason" className="textarea" rows={2} value={f.reason} onChange={set('reason')} aria-invalid={Boolean(fields.reason)} placeholder="Shown in the bill’s history" />
            </div>
            {error && (
              <div className="notice notice-warn" role="alert">
                <Icon name="alert" size={18} /> {error}
              </div>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
