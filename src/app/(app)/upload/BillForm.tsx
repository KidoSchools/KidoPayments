'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { allocateSplit, checkTotal } from '@/domain/billMath';
import { centresOutside, outsideMessage } from '@/domain/billedTo';
import { GST_STATES, stateOfGstin } from '@/domain/gstStates';
import { COMPANIES, COMPANY_LABELS, type Company, type Confidence as Level } from '@/domain/types';
import { Combo } from '@/components/Combo';
import { Confidence, ConfidenceKey } from '@/components/Confidence';
import { Dialog } from '@/components/Dialog';
import { FileDrop, FilePreview } from '@/components/FileDrop';
import { Icon } from '@/components/Icon';
import { StatusPill } from '@/components/StatusPill';
import { useToast } from '@/components/Toast';
import { ApiError, apiFetch, paiseToInput, rupeesToPaise, uploadFile } from '@/lib/client';
import { formatDate } from '@/lib/dates';
import { formatINR } from '@/lib/money';
import type { BillDetailJson, Option } from '@/lib/viewTypes';
import type { BillReading } from '@/server/extraction';
import { ApprovalPicker } from './ApprovalPicker';
import { SplitEditor, splitFromBill, type SplitMethod, type SplitRowState } from './SplitEditor';

export interface BillFormProps {
  initial: BillDetailJson | null;
  centres: Option[];
  categories: Option[];
  baseCentreId: string | null;
  extractionOn: boolean;
  maxMb: number;
}

type TextKey = 'vendorName' | 'gstin' | 'invoiceNo' | 'invoiceDate' | 'billDueDate';
type AmountKey = 'base' | 'cgst' | 'sgst' | 'igst' | 'total';
type FormState = Record<TextKey | AmountKey, string>;
interface FileInfo {
  id: string;
  name: string;
  contentType: string;
}
interface VendorMatch {
  id: string;
  legalName: string;
  status: string;
}

const AMOUNT_LABELS: Record<AmountKey, string> = { base: 'Base amount (₹)', cgst: 'CGST (₹)', sgst: 'SGST (₹)', igst: 'IGST (₹)', total: 'Bill total (₹)' };

function fromBill(d: BillDetailJson | null): FormState {
  const b = d?.bill;
  const a = b?.amounts;
  return {
    vendorName: b?.vendorName ?? '',
    gstin: b?.gstin ?? '',
    invoiceNo: b?.invoiceNo ?? '',
    invoiceDate: b?.invoiceDate?.slice(0, 10) ?? '',
    billDueDate: b?.billDueDate?.slice(0, 10) ?? '',
    base: paiseToInput(a?.base),
    cgst: a?.cgst ? paiseToInput(a.cgst) : '',
    sgst: a?.sgst ? paiseToInput(a.sgst) : '',
    igst: a?.igst ? paiseToInput(a.igst) : '',
    total: paiseToInput(a?.total),
  };
}

export function BillForm({ initial, centres, categories, baseCentreId, extractionOn, maxMb }: BillFormProps) {
  const router = useRouter();
  const toast = useToast();
  const b = initial?.bill;

  const [billId, setBillId] = useState<string | null>(b?._id ?? null);
  const [number, setNumber] = useState(b?.number ?? '');
  const [billFile, setBillFile] = useState<FileInfo | null>(() => {
    const f = initial?.files.find((x) => x.isBill);
    return f ? { id: f.id, name: f.name, contentType: f.contentType } : null;
  });
  const [otherFiles, setOtherFiles] = useState<FileInfo[]>(() => (initial?.files ?? []).filter((x) => !x.isBill).map((f) => ({ id: f.id, name: f.name, contentType: f.contentType })));
  const [reading, setReading] = useState<BillReading | null>(b?.read ?? null);
  const [form, setForm] = useState<FormState>(() => fromBill(initial));
  const [vendorId, setVendorId] = useState<string | null>(b?.vendorId ?? null);
  const [billedTo, setBilledTo] = useState<Company | ''>(b?.billedTo ?? '');
  const [billedToGstin, setBilledToGstin] = useState(b?.billedToGstin ?? '');
  const [vendorState, setVendorState] = useState(b?.vendorState ?? '');
  const [vendorMatch, setVendorMatch] = useState<VendorMatch | null>(initial?.vendor ? { id: initial.vendor.id, legalName: initial.vendor.legalName, status: initial.vendor.status } : null);
  const [categoryId, setCategoryId] = useState<string | null>(b?.categoryId ?? null);
  const [suggestion, setSuggestion] = useState<{ categoryId: string; confidence: Level } | null>(
    b?.categorySuggestion?.categoryId ? { categoryId: b.categorySuggestion.categoryId, confidence: b.categorySuggestion.confidence ?? 'medium' } : null,
  );
  const initialSplit = splitFromBill(b?.split, baseCentreId);
  const [splitMethod, setSplitMethod] = useState<SplitMethod>(initialSplit.method);
  const [splitRows, setSplitRows] = useState<SplitRowState[]>(initialSplit.rows);
  const [envMode, setEnvMode] = useState<'none' | 'email' | 'po'>(b?.envelope?.mode ?? 'none');
  const [approvalId, setApprovalId] = useState<string | null>(b?.envelope?.approvalId ?? null);
  const [overReason, setOverReason] = useState(b?.overReason ?? '');
  const [notes, setNotes] = useState(b?.notes ?? '');
  const [urgent, setUrgent] = useState(Boolean(b?.urgent));
  const [checks, setChecks] = useState(initial?.checks ?? null);
  const [uploading, setUploading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  /** The person chose to type the details, or reading failed. */
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState<'save' | 'submit' | null>(null);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [vendorDialog, setVendorDialog] = useState(false);
  const [dupView, setDupView] = useState<string | null>(null);

  const paise = (k: AmountKey) => rupeesToPaise(form[k]);
  const total = paise('total') ?? 0;

  const payload = useMemo(
    () => ({
      vendorId,
      vendorName: form.vendorName,
      gstin: form.gstin,
      billedTo: billedTo || null,
      billedToGstin,
      vendorState,
      invoiceNo: form.invoiceNo,
      invoiceDate: form.invoiceDate || null,
      billDueDate: form.billDueDate || null,
      amounts: { base: paise('base'), cgst: paise('cgst') ?? 0, sgst: paise('sgst') ?? 0, igst: paise('igst') ?? 0, total: paise('total') },
      categoryId,
      split: {
        method: splitMethod,
        rows: splitRows
          .filter((r) => r.costCentreId)
          .map((r) => ({ costCentreId: r.costCentreId!, pct: Number.parseFloat(r.pct) || 0, amount: rupeesToPaise(r.amount) ?? 0 })),
      },
      envelope: { mode: envMode, approvalId: envMode === 'none' ? null : approvalId },
      overReason,
      notes,
      urgent,
      billFileId: billFile?.id ?? null,
      otherFileIds: otherFiles.map((f) => f.id),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vendorId, billedTo, billedToGstin, vendorState, form, categoryId, splitMethod, splitRows, envMode, approvalId, overReason, notes, urgent, billFile, otherFiles],
  );

  const refreshChecks = useCallback(async (id: string) => {
    const detail = await apiFetch<BillDetailJson>(`/api/bills/${id}`).catch(() => null);
    if (detail) {
      setChecks(detail.checks);
      if (detail.checks.vendor.kind === 'matched') setVendorMatch({ id: detail.checks.vendor.id, legalName: detail.checks.vendor.legalName, status: detail.checks.vendor.status });
    }
  }, []);

  /** Saves the draft, creating it the first time. Returns the bill id. */
  const save = useCallback(
    async (body = payload): Promise<string> => {
      setFieldErrors({});
      const saved = billId
        ? await apiFetch<{ _id: string; number: string }>(`/api/bills/${billId}`, { method: 'PUT', json: body })
        : await apiFetch<{ _id: string; number: string }>('/api/bills', { json: body });
      if (!billId) {
        setBillId(saved._id);
        setNumber(saved.number);
        window.history.replaceState(null, '', `/upload?id=${saved._id}`);
      }
      await refreshChecks(saved._id);
      return saved._id;
    },
    [billId, payload, refreshChecks],
  );

  // Quietly save changes once a draft exists.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!billId) return;
    const t = setTimeout(() => save().catch(() => {}), 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload]);

  // Match the vendor by GSTIN as it is typed.
  useEffect(() => {
    const gstin = form.gstin.toUpperCase().replace(/\s/g, '');
    if (gstin.length !== 15) {
      // GSTIN cleared and no vendor picked: drop the old match (async, so it isn't a render-time cascade).
      if (gstin || vendorId) return;
      const t = setTimeout(() => setVendorMatch(null), 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(async () => {
      const found = await apiFetch<{ id: string; legalName: string; gstin: string; status: string }[]>(`/api/vendors?brief=1&q=${encodeURIComponent(gstin)}`).catch(() => []);
      const exact = found.find((v) => v.gstin === gstin);
      setVendorMatch(exact ? { id: exact.id, legalName: exact.legalName, status: exact.status } : null);
      setVendorId(exact ? exact.id : null);
    }, 400);
    return () => clearTimeout(t);
  }, [form.gstin, vendorId]);

  const onBillFile = async (f: File) => {
    setUploading(true);
    setError('');
    try {
      const up = await uploadFile(f, 'bill');
      setBillFile({ id: up.id, name: up.name, contentType: up.contentType });
      setReading(null);
      await save({ ...payload, billFileId: up.id });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const extract = async () => {
    if (!billId) return;
    setExtracting(true);
    setError('');
    try {
      const r = await apiFetch<{ reading: BillReading; vendor: VendorMatch | null; suggestion: { categoryId: string; confidence: Level } | null }>(`/api/bills/${billId}/extract`, { method: 'POST' });
      const rd = r.reading;
      setReading(rd);
      setForm({
        vendorName: r.vendor?.legalName ?? rd.vendorName.value ?? '',
        gstin: rd.gstin.value ?? '',
        invoiceNo: rd.invoiceNo.value ?? '',
        invoiceDate: rd.invoiceDate.value ?? '',
        billDueDate: rd.dueDate.value ?? '',
        base: paiseToInput(rd.base.value),
        cgst: paiseToInput(rd.cgst.value ?? 0),
        sgst: paiseToInput(rd.sgst.value ?? 0),
        igst: paiseToInput(rd.igst.value ?? 0),
        total: paiseToInput(rd.total.value),
      });
      setBilledTo(rd.billedTo?.value ?? '');
      setBilledToGstin(rd.billedToGstin?.value ?? '');
      setVendorState(rd.vendorState?.value ?? '');
      setVendorMatch(r.vendor);
      setVendorId(r.vendor?.id ?? null);
      if (r.suggestion) {
        setSuggestion(r.suggestion);
        setCategoryId(r.suggestion.categoryId);
      }
    } catch (e) {
      setError((e as Error).message);
      setManual(true);
    } finally {
      setExtracting(false);
    }
  };

  /* ---- what was read vs. what is entered ---- */
  const readText = (k: TextKey): string | null => {
    if (!reading) return null;
    const key = k === 'billDueDate' ? 'dueDate' : k;
    return (reading[key as keyof BillReading]?.value as string | null) ?? null;
  };
  const readConf = (k: TextKey | AmountKey): Level | null => {
    if (!reading) return null;
    const key = k === 'billDueDate' ? 'dueDate' : k;
    const r = reading[key as keyof BillReading];
    return r && r.value != null ? r.confidence : null;
  };
  const editedText = (k: TextKey) => {
    const r = readText(k);
    if (r == null) return false;
    const norm = (s: string) => (k === 'gstin' ? s.toUpperCase().replace(/\s/g, '') : s.trim());
    return norm(r) !== norm(form[k]);
  };
  const editedAmount = (k: AmountKey) => {
    const r = reading?.[k]?.value;
    if (r == null) return false;
    return r !== (paise(k) ?? 0);
  };
  const undo = (k: TextKey | AmountKey) =>
    setForm((f) => ({
      ...f,
      [k]: (['base', 'cgst', 'sgst', 'igst', 'total'] as string[]).includes(k) ? paiseToInput(reading?.[k as AmountKey]?.value ?? null) : (readText(k as TextKey) ?? ''),
    }));

  /* ---- client-side checks (instant) ---- */
  const haveAmounts = paise('base') != null && paise('total') != null;
  const totals = haveAmounts ? checkTotal({ base: paise('base')!, cgst: paise('cgst') ?? 0, sgst: paise('sgst') ?? 0, igst: paise('igst') ?? 0, total }) : null;
  const filledRows = splitRows.filter((r) => r.costCentreId);
  const splitOk =
    splitMethod === 'single'
      ? filledRows.length === 1
      : allocateSplit(total, splitMethod, filledRows.map((r) => ({ costCentreId: r.costCentreId!, pct: Number.parseFloat(r.pct) || 0, amount: rupeesToPaise(r.amount) ?? 0 }))).ok;
  const envelopeOver = checks?.envelope && checks.envelope.usage.overBy > 0;
  const reasons: string[] = [];
  if (!billFile) reasons.push('upload the bill');
  if (!form.vendorName && !vendorId) reasons.push('add the vendor');
  if (!billedTo) reasons.push('say who it’s billed to');
  if (!form.invoiceNo) reasons.push('add the invoice number');
  if (!form.invoiceDate) reasons.push('add the invoice date');
  if (!haveAmounts) reasons.push('add the base amount and total');
  else if (totals && !totals.matches) reasons.push('make Base + GST match the total');
  if (!categoryId) reasons.push('pick a cost category');
  if (!splitOk) reasons.push(splitMethod === 'single' ? 'pick the cost centre' : 'allocate the full total');
  if (envMode !== 'none' && !approvalId) reasons.push(`pick the ${envMode === 'po' ? 'PO' : 'email approval'}`);
  if (envelopeOver && !overReason.trim()) reasons.push('say why it’s over the approved amount');
  if (checks?.duplicates.length) reasons.push('this invoice was already submitted');
  const canSubmit = reasons.length === 0 && !busy;
  const centreCompany = new Map(centres.map((c) => [c.id, c.company]));
  const outside = centresOutside(billedTo || null, filledRows.map((r) => ({ name: centres.find((c) => c.id === r.costCentreId)?.label ?? '', company: centreCompany.get(r.costCentreId!) })));
  const readBilledTo = reading?.billedTo?.value ? reading.billedTo : null;

  const submit = async () => {
    setBusy('submit');
    setError('');
    try {
      const id = await save();
      const sent = await apiFetch<{ newVendorId?: string | null }>(`/api/bills/${id}/submit`, { method: 'POST' });
      if (sent.newVendorId) {
        toast({ text: `${number || 'Bill'} sent for approval. Now add the new vendor’s details for Finance.` });
        router.push(`/vendors/${sent.newVendorId}?bill=${id}`);
      } else {
        toast({ text: `${number || 'Bill'} sent for approval` });
        router.push('/bills');
      }
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError) setFieldErrors(e.fields);
    } finally {
      setBusy(null);
    }
  };

  const saveDraft = async () => {
    setBusy('save');
    setError('');
    try {
      await save();
      toast({ text: 'Draft saved' });
      router.push('/bills?status=draft');
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError) setFieldErrors(e.fields);
    } finally {
      setBusy(null);
    }
  };

  const deleteDraft = async () => {
    if (!billId || !window.confirm('Delete this draft? This can’t be undone.')) return;
    await apiFetch(`/api/bills/${billId}`, { method: 'DELETE' });
    toast({ text: 'Draft deleted' });
    router.push('/bills');
    router.refresh();
  };

  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.label ?? '';

  const textField = (k: TextKey, label: string, opts: { full?: boolean; type?: string } = {}) => {
    const edited = editedText(k);
    const conf = readConf(k);
    return (
      <div className={`field${opts.full ? ' full' : ''}${edited ? ' field-edited' : ''}`}>
        <label htmlFor={`f-${k}`}>
          {label} {conf && !edited && <Confidence level={conf} />}
        </label>
        <input
          id={`f-${k}`}
          className="input"
          type={opts.type ?? 'text'}
          value={form[k]}
          onChange={(e) => {
            setForm({ ...form, [k]: e.target.value });
            if (k === 'vendorName' && vendorMatch && e.target.value !== vendorMatch.legalName && !form.gstin) {
              setVendorMatch(null);
              setVendorId(null);
            }
          }}
          aria-invalid={Boolean(fieldErrors[k]) || undefined}
        />
        {edited && (
          <span className="edited-note">
            Edited · read as {k.toLowerCase().includes('date') ? formatDate(readText(k)) : readText(k)}{' '}
            <button type="button" className="btn-link small" onClick={() => undo(k)}>
              Undo
            </button>
          </span>
        )}
        {fieldErrors[k] && <span className="field-error">{fieldErrors[k]}</span>}
      </div>
    );
  };

  const amountField = (k: AmountKey) => {
    const edited = editedAmount(k);
    const conf = readConf(k);
    return (
      <div key={k} className={`field${edited ? ' field-edited' : ''}`}>
        <label htmlFor={`f-${k}`}>
          {AMOUNT_LABELS[k]} {conf && !edited && <Confidence level={conf} />}
        </label>
        <input id={`f-${k}`} className="input num" inputMode="decimal" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} onBlur={() => form[k] && setForm((f) => ({ ...f, [k]: paiseToInput(rupeesToPaise(f[k])) }))} />
        {edited && (
          <span className="edited-note">
            Edited · read as {formatINR(reading![k].value!)}{' '}
            <button type="button" className="btn-link small" onClick={() => undo(k)}>
              Undo
            </button>
          </span>
        )}
      </div>
    );
  };

  const showFields = Boolean(reading) || !extractionOn || manual || Boolean(b?.invoiceNo || b?.amounts?.total);

  return (
    <>
      <div className="page-head">
        <div>
          <Link href="/bills" className="back-link">
            <Icon name="back" size={16} /> All bills
          </Link>
          <h1 className="page-title">{b?.status === 'sent_back' ? 'Fix And Resubmit' : 'Upload A Bill'}</h1>
          {number && (
            <p className="page-sub">
              {number} · <StatusPill status={b?.status ?? 'draft'} />
            </p>
          )}
        </div>
      </div>

      {b?.status === 'sent_back' && (
        <div className="notice notice-warn" role="status">
          <Icon name="alert" size={18} />
          <span>
            <strong>Sent back:</strong> {[...(b.history ?? [])].reverse().find((h) => h.action === 'send_back')?.comment ?? 'See the bill history.'}
          </span>
        </div>
      )}
      {error && (
        <div className="notice notice-warn" role="alert">
          <Icon name="alert" size={18} />
          {error}
        </div>
      )}

      <div className="grid-2">
        {/* ---------------- Left: details ---------------- */}
        <div className="stack-lg">
          <section className="card" aria-labelledby="details-h">
            <div className="row-between">
              <h2 id="details-h" className="card-title">
                Bill Details
              </h2>
              {reading && <ConfidenceKey />}
            </div>

            {!billFile && <p className="muted">Upload the bill on the right. We’ll read the details for you to check.</p>}

            {billFile && !reading && extractionOn && (
              <div className="notice notice-plain" style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <span>{extracting ? 'Reading the bill…' : manual ? 'Enter the details from the bill below, or try reading it again.' : 'Bill uploaded. We can read the details from it.'}</span>
                <span className="row">
                  {!manual && (
                    <button type="button" className="btn-link small" onClick={() => setManual(true)} disabled={extracting}>
                      Enter by hand
                    </button>
                  )}
                  <button type="button" className="btn btn-primary btn-sm" onClick={extract} disabled={extracting || !billId}>
                    <Icon name="spark" size={16} /> {extracting ? 'Reading…' : manual ? 'Try reading again' : 'Extract details'}
                  </button>
                </span>
              </div>
            )}
            {billFile && !extractionOn && !reading && <p className="small muted">Bill reading isn’t set up yet. Enter the details from the bill.</p>}

            {showFields && billFile && (
              <>
                <div className="fields-grid">
                  {textField('vendorName', 'Vendor name', { full: true })}
                  {textField('gstin', 'Vendor GSTIN')}
                  {textField('invoiceNo', 'Invoice number')}
                  {textField('invoiceDate', 'Invoice date', { type: 'date' })}
                  {textField('billDueDate', 'Due date (if on the bill)', { type: 'date' })}
                </div>
                <div className="fields-grid">
                  <div className={`field${readBilledTo && billedTo !== readBilledTo.value ? ' field-edited' : ''}`}>
                    <label htmlFor="f-billedTo">
                      Billed to {readBilledTo && billedTo === readBilledTo.value && <Confidence level={readBilledTo.confidence} />}
                    </label>
                    <select id="f-billedTo" className="select" value={billedTo} onChange={(e) => setBilledTo(e.target.value as Company | '')} aria-invalid={Boolean(fieldErrors.billedTo)}>
                      <option value="">Pick the company on the bill</option>
                      {COMPANIES.map((c) => (
                        <option key={c} value={c}>
                          {COMPANY_LABELS[c]}
                        </option>
                      ))}
                    </select>
                    {readBilledTo && billedTo !== readBilledTo.value ? (
                      <span className="edited-note">
                        Edited · the bill says {COMPANY_LABELS[readBilledTo.value!]}{' '}
                        <button type="button" className="btn-link small" onClick={() => setBilledTo(readBilledTo.value!)}>
                          Undo
                        </button>
                      </span>
                    ) : (
                      <span className="field-hint">The company in the bill’s Bill To. It’s booked in that company’s books.</span>
                    )}
                  </div>
                  <div className="field">
                    <label htmlFor="f-billedToGstin">
                      Bill To GSTIN <span className="optional">(optional)</span>
                    </label>
                    <input id="f-billedToGstin" className="input" value={billedToGstin} onChange={(e) => setBilledToGstin(e.target.value.toUpperCase().replace(/\s/g, ''))} aria-invalid={Boolean(fieldErrors.billedToGstin)} maxLength={15} />
                    {fieldErrors.billedToGstin ? <span className="field-error">{fieldErrors.billedToGstin}</span> : <span className="field-hint">{stateOfGstin(billedToGstin) ? `Destination of supply: ${stateOfGstin(billedToGstin)!.name}` : 'Kid-O’s or Amelio’s GSTIN as printed on the bill.'}</span>}
                  </div>
                  <div className="field">
                    <label htmlFor="f-vendorState">Vendor’s state</label>
                    <select id="f-vendorState" className="select" value={vendorState} onChange={(e) => setVendorState(e.target.value)}>
                      <option value="">Pick the state in the vendor’s address</option>
                      {GST_STATES.map((st) => (
                        <option key={st.code} value={st.code}>
                          {st.name}
                        </option>
                      ))}
                    </select>
                    <span className="field-hint">Source of supply, from the vendor’s address on the bill.</span>
                  </div>
                </div>
                <div className="fields-grid-3">{(['base', 'cgst', 'sgst', 'igst', 'total'] as AmountKey[]).map(amountField)}</div>
                {reading && extractionOn && (
                  <button type="button" className="btn-link small" style={{ alignSelf: 'flex-start' }} onClick={extract} disabled={extracting}>
                    {extracting ? 'Reading…' : 'Extract again'}
                  </button>
                )}
              </>
            )}
          </section>

          {billFile && showFields && (
            <section className="card" aria-labelledby="checks-h">
              <h2 id="checks-h" className="card-title">
                Checks
              </h2>
              {totals ? (
                totals.matches ? (
                  <div className="notice notice-ok">
                    <Icon name="check" size={18} />
                    Base + GST = {formatINR(totals.parts)}, which matches the bill total
                  </div>
                ) : (
                  <div className="notice notice-warn">
                    <Icon name="alert" size={18} />
                    Base + GST = {formatINR(totals.parts)}, but the bill total is {formatINR(totals.total)} ({formatINR(Math.abs(totals.difference))} {totals.difference > 0 ? 'short' : 'over'})
                  </div>
                )
              ) : (
                <div className="notice notice-plain">Enter the base amount and total to check them.</div>
              )}
              {vendorMatch ? (
                <div className={`notice ${vendorMatch.status === 'blocked' ? 'notice-warn' : 'notice-ok'}`}>
                  <Icon name={vendorMatch.status === 'blocked' ? 'alert' : 'check'} size={18} />
                  <span>
                    Vendor found: <strong>{vendorMatch.legalName}</strong>
                    {vendorMatch.status === 'to_verify' && ' · Finance still needs to verify this vendor'}
                    {vendorMatch.status === 'blocked' && ' · This vendor is blocked. Talk to Finance.'}
                  </span>
                </div>
              ) : form.vendorName ? (
                <div className="notice notice-info" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <span>
                    <strong>New vendor:</strong> added from the bill for Finance to verify
                  </span>
                  <button type="button" className="btn-link small" onClick={() => setVendorDialog(true)}>
                    Add more details
                  </button>
                </div>
              ) : null}
              {billedTo && outside.length > 0 && (
                <div className="notice notice-warn" role="alert">
                  <Icon name="alert" size={18} />
                  <span>{outsideMessage(billedTo, outside)}</span>
                </div>
              )}
              {checks?.billedTo?.stateWarning && (
                <div className="notice notice-warn">
                  <Icon name="alert" size={18} />
                  <span>{checks.billedTo.stateWarning}</span>
                </div>
              )}
              {checks?.duplicates.length ? (
                <div className="notice notice-warn" role="alert">
                  <Icon name="alert" size={18} />
                  <span>
                    This invoice was already submitted as{' '}
                    {checks.duplicates.map((d, i) => (
                      <span key={d.id}>
                        {i > 0 && ', '}
                        {d.number}{' '}
                        <button type="button" className="btn-link" onClick={() => setDupView(d.id)}>
                          View earlier bill
                        </button>
                      </span>
                    ))}
                  </span>
                </div>
              ) : form.invoiceNo && (vendorMatch || form.gstin) ? (
                <div className="notice notice-ok">
                  <Icon name="check" size={18} /> Not submitted before
                </div>
              ) : null}
            </section>
          )}

          <section className="card" aria-labelledby="cat-h">
            <h2 id="cat-h" className="card-title">
              Cost Category &amp; Cost Centre
            </h2>
            <div className={`field${suggestion && categoryId !== suggestion.categoryId ? ' field-edited' : ''}`}>
              <label htmlFor="f-category">
                Cost category {suggestion && categoryId === suggestion.categoryId && <Confidence level={suggestion.confidence} />}
              </label>
              <Combo id="f-category" options={categories} value={categoryId} onChange={setCategoryId} placeholder="Pick a cost category" />
              {suggestion && categoryId !== suggestion.categoryId && (
                <span className="edited-note">
                  Edited · suggested {categoryName(suggestion.categoryId)}{' '}
                  <button type="button" className="btn-link small" onClick={() => setCategoryId(suggestion.categoryId)}>
                    Undo
                  </button>
                </span>
              )}
              {suggestion && categoryId === suggestion.categoryId && <span className="field-hint">Suggested from this vendor’s bills</span>}
            </div>
            <SplitEditor
              centres={centres}
              total={total}
              method={splitMethod}
              rows={splitRows}
              onChange={(m, rows) => {
                setSplitMethod(m);
                setSplitRows(rows);
              }}
            />
          </section>
        </div>

        {/* ---------------- Right: documents ---------------- */}
        <div className="stack-lg">
          <section className="card" aria-labelledby="bill-h">
            <h2 id="bill-h" className="card-title">
              The Bill <span className="optional">Required</span>
            </h2>
            {!billFile ? (
              <FileDrop accept="application/pdf,image/*" onFile={onBillFile} busy={uploading} camera maxMb={maxMb} />
            ) : (
              <>
                <FilePreview id={billFile.id} contentType={billFile.contentType} name={billFile.name} />
                <div className="row-between small">
                  <span className="muted">{billFile.name}</span>
                  <span className="row" style={{ gap: 16 }}>
                    <label className="btn-link" style={{ cursor: 'pointer' }}>
                      Upload a different bill
                      <input type="file" accept="application/pdf,image/*" hidden onChange={(e) => e.target.files?.[0] && onBillFile(e.target.files[0])} />
                    </label>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => {
                        setBillFile(null);
                        setReading(null);
                      }}
                    >
                      Remove
                    </button>
                  </span>
                </div>
              </>
            )}
          </section>

          <section className="card" aria-labelledby="env-h">
            <h2 id="env-h" className="card-title">
              Earlier Approval Or Purchase Order <span className="optional">Optional</span>
            </h2>
            <ApprovalPicker
              mode={envMode}
              approvalId={approvalId}
              billId={billId}
              total={total}
              overReason={overReason}
              maxMb={maxMb}
              onChange={(m, id) => {
                setEnvMode(m);
                setApprovalId(id);
              }}
              onOverReason={setOverReason}
            />
          </section>

          <section className="card" aria-labelledby="docs-h">
            <h2 id="docs-h" className="card-title">
              Other Documents &amp; Notes <span className="optional">Optional</span>
            </h2>
            {otherFiles.map((f) => (
              <div key={f.id} className="file-row">
                <Icon name="file" size={18} />
                <a href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">
                  {f.name}
                </a>
                <button type="button" className="btn-link small" style={{ marginLeft: 'auto' }} onClick={() => setOtherFiles(otherFiles.filter((x) => x.id !== f.id))}>
                  Remove
                </button>
              </div>
            ))}
            {otherFiles.length < 10 && (
              <FileDrop
                accept="application/pdf,image/*,.eml,.msg"
                maxMb={maxMb}
                title="Add a document"
                hint="Quotes, delivery notes, photos"
                onFile={async (f) => {
                  try {
                    const up = await uploadFile(f, 'document');
                    setOtherFiles((list) => [...list, { id: up.id, name: up.name, contentType: up.contentType }]);
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              />
            )}
            <div className="field">
              <label htmlFor="f-notes">Notes for the approver</label>
              <textarea id="f-notes" className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </section>

          <section className="card">
            <label className="check">
              <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
              <span>
                <strong>Urgent</strong> · needs to go in the next payment run
              </span>
            </label>
            {reasons.length > 0 && (
              <p className="small muted" id="submit-why" style={{ margin: 0 }}>
                To submit, {reasons.join(', ')}.
              </p>
            )}
            <div className="row desktop-only">
              <button type="button" className="btn btn-secondary" onClick={saveDraft} disabled={busy !== null}>
                {busy === 'save' ? 'Saving…' : 'Save draft'}
              </button>
              <button type="button" className="btn btn-primary" onClick={submit} disabled={!canSubmit} aria-describedby={reasons.length ? 'submit-why' : undefined}>
                {busy === 'submit' ? 'Submitting…' : 'Submit for approval'}
              </button>
              {billId && b?.status !== 'sent_back' && (
                <button type="button" className="btn-link small" onClick={deleteDraft} style={{ marginLeft: 'auto' }}>
                  Delete draft
                </button>
              )}
            </div>
          </section>
        </div>
      </div>

      <div className="mobile-actions">
        <button type="button" className="btn btn-secondary" onClick={saveDraft} disabled={busy !== null}>
          Save draft
        </button>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={!canSubmit}>
          Submit
        </button>
      </div>

      {vendorDialog && (
        <NewVendorDialog
          name={form.vendorName}
          gstin={form.gstin}
          onClose={() => setVendorDialog(false)}
          onSaved={(v) => {
            setVendorId(v.id);
            setVendorMatch(v);
            setForm((f) => ({ ...f, vendorName: v.legalName }));
            setVendorDialog(false);
          }}
        />
      )}
      {dupView && <EarlierBill id={dupView} onClose={() => setDupView(null)} />}
    </>
  );
}

/** Requester's short vendor form: "Save and go back to the bill". */
function NewVendorDialog({ name, gstin, onClose, onSaved }: { name: string; gstin: string; onClose: () => void; onSaved: (v: VendorMatch) => void }) {
  const [v, setV] = useState({ legalName: name, gstin, pan: '', address: '', contactName: '', phone: '', accountsEmail: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const save = async () => {
    try {
      const saved = await apiFetch<{ _id: string; legalName: string; status: string }>('/api/vendors', { json: v });
      onSaved({ id: saved._id, legalName: saved.legalName, status: saved.status });
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError) setErrors(e.fields);
    }
  };
  const field = (k: keyof typeof v, label: string, full = false) => (
    <div className={`field${full ? ' full' : ''}`}>
      <label htmlFor={`nv-${k}`}>{label}</label>
      <input id={`nv-${k}`} className="input" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} aria-invalid={Boolean(errors[k]) || undefined} />
      {errors[k] && <span className="field-error">{errors[k]}</span>}
    </div>
  );
  return (
    <Dialog
      title="New Vendor"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            Save and go back to the bill
          </button>
        </>
      }
    >
      <p className="muted small" style={{ margin: 0 }}>
        Finance will check these details and add the bank account before the bill is paid.
      </p>
      {error && <div className="notice notice-warn">{error}</div>}
      <div className="fields-grid">
        {field('legalName', 'Legal name', true)}
        {field('gstin', 'GSTIN')}
        {field('pan', 'PAN')}
        {field('address', 'Address', true)}
        {field('contactName', 'Contact person')}
        {field('phone', 'Phone')}
        {field('accountsEmail', 'Accounts email', true)}
      </div>
    </Dialog>
  );
}

function EarlierBill({ id, onClose }: { id: string; onClose: () => void }) {
  const [d, setD] = useState<BillDetailJson | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    apiFetch<BillDetailJson>(`/api/bills/${id}`)
      .then(setD)
      .catch(() => setErr('You can’t open that bill. Ask Finance if you need it.'));
  }, [id]);
  return (
    <Dialog title="Earlier Bill" onClose={onClose}>
      {err && <p>{err}</p>}
      {d && (
        <dl className="stat-list">
          <div>
            <dt>Bill</dt>
            <dd>{d.bill.number}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              <StatusPill status={d.bill.status} />
            </dd>
          </div>
          <div>
            <dt>Requester</dt>
            <dd>{d.requester}</dd>
          </div>
          <div>
            <dt>Vendor</dt>
            <dd>{d.bill.vendorName}</dd>
          </div>
          <div>
            <dt>Invoice</dt>
            <dd>
              {d.bill.invoiceNo} · {formatDate(d.bill.invoiceDate)}
            </dd>
          </div>
          <div>
            <dt>Total</dt>
            <dd>{formatINR(d.bill.amounts?.total ?? 0)}</dd>
          </div>
        </dl>
      )}
    </Dialog>
  );
}
