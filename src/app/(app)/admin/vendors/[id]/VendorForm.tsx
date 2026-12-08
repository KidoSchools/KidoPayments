'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Combo } from '@/components/Combo';
import { Icon } from '@/components/Icon';
import { useToast } from '@/components/Toast';
import { TDS_SECTION_LABELS, TDS_SECTIONS, type TdsSection } from '@/domain/types';
import { ApiError, apiFetch, uploadFile } from '@/lib/client';
import { formatDate } from '@/lib/dates';
import type { Option } from '@/lib/viewTypes';

type DocKind = 'gst' | 'pan' | 'cheque' | 'other';
const DOC_LABELS: Record<DocKind, string> = { gst: 'GST certificate', pan: 'PAN card', cheque: 'Cancelled cheque', other: 'Other' };

export interface VendorJson {
  _id: string;
  legalName: string;
  gstin?: string;
  pan?: string;
  entityType?: 'company' | 'firm' | 'individual';
  address?: string;
  contactName?: string;
  phone?: string;
  accountsEmail?: string;
  tdsRates?: { categoryId: string | null; section: TdsSection; rate: number }[];
  ldc?: { number?: string; rate?: number | null; validUntil?: string | null } | null;
  bank?: { holder?: string; account?: string; ifsc?: string };
  termsDays?: number | null;
  usualCategoryId?: string | null;
  msme?: boolean;
  documents?: { kind: DocKind; fileId: string }[];
  status: 'to_verify' | 'verified' | 'blocked';
  verifiedAt?: string;
}

interface TdsRow {
  categoryId: string | null;
  section: TdsSection;
  rate: string;
}

export function VendorForm({ vendor, categories, fileNames }: { vendor: VendorJson | null; categories: Option[]; fileNames: Record<string, string> }) {
  const router = useRouter();
  const toast = useToast();
  const v = vendor;
  const [f, setF] = useState({
    legalName: v?.legalName ?? '',
    gstin: v?.gstin ?? '',
    pan: v?.pan ?? '',
    entityType: v?.entityType ?? 'company',
    address: v?.address ?? '',
    contactName: v?.contactName ?? '',
    phone: v?.phone ?? '',
    accountsEmail: v?.accountsEmail ?? '',
    holder: v?.bank?.holder ?? '',
    account: v?.bank?.account ?? '',
    ifsc: v?.bank?.ifsc ?? '',
    termsDays: v?.termsDays != null ? String(v.termsDays) : '',
    msme: Boolean(v?.msme),
    ldcNumber: v?.ldc?.number ?? '',
    ldcRate: v?.ldc?.rate != null ? String(v.ldc.rate) : '',
    ldcUntil: v?.ldc?.validUntil ? v.ldc.validUntil.slice(0, 10) : '',
  });
  const [usualCategory, setUsualCategory] = useState<string | null>(v?.usualCategoryId ?? null);
  const [tds, setTds] = useState<TdsRow[]>(
    v?.tdsRates?.length ? v.tdsRates.map((r) => ({ categoryId: r.categoryId, section: r.section, rate: String(r.rate) })) : [{ categoryId: null, section: '194C', rate: '2' }],
  );
  const [docs, setDocs] = useState<{ kind: DocKind; fileId: string; name: string }[]>((v?.documents ?? []).map((d) => ({ ...d, name: fileNames[d.fileId] ?? 'Document' })));
  const [docKind, setDocKind] = useState<DocKind>('gst');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });

  const body = () => ({
    legalName: f.legalName,
    gstin: f.gstin,
    pan: f.pan,
    entityType: f.entityType,
    address: f.address,
    contactName: f.contactName,
    phone: f.phone,
    accountsEmail: f.accountsEmail,
    bank: { holder: f.holder, account: f.account, ifsc: f.ifsc },
    termsDays: f.termsDays === '' ? null : Number(f.termsDays),
    msme: f.msme,
    usualCategoryId: usualCategory,
    tdsRates: tds.map((r) => ({ categoryId: r.categoryId, section: r.section, rate: r.section === 'none' ? 0 : Number(r.rate) || 0 })),
    ldc: f.ldcNumber ? { number: f.ldcNumber, rate: f.ldcRate === '' ? null : Number(f.ldcRate), validUntil: f.ldcUntil || null } : null,
    documents: docs.map((d) => ({ kind: d.kind, fileId: d.fileId })),
  });

  const save = async (verify: boolean) => {
    setBusy(true);
    setError('');
    setFields({});
    setProblems([]);
    try {
      const q = verify ? '?verify=1' : '';
      const saved = v
        ? await apiFetch<{ _id: string; status: string }>(`/api/vendors/${v._id}${q}`, { method: 'PUT', json: body() })
        : await apiFetch<{ _id: string; status: string }>(`/api/vendors${q}`, { json: body() });
      toast({ text: verify ? `${f.legalName} is verified` : saved.status === 'to_verify' && v?.status === 'verified' ? 'Saved. Bank details changed, so it needs verifying again.' : `Saved ${f.legalName}` });
      if (!v) router.replace(`/admin/vendors/${saved._id}`);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError) {
        setFields(e.fields);
        const p = (e.details as { problems?: string[] } | undefined)?.problems;
        if (p) setProblems(p);
      }
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (status: 'blocked' | 'to_verify') => {
    if (!v) return;
    setBusy(true);
    try {
      await apiFetch(`/api/vendors/${v._id}`, { method: 'PATCH', json: { status } });
      toast({ text: status === 'blocked' ? `${v.legalName} is blocked` : `${v.legalName} is unblocked and needs verifying` });
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addDoc = async (file: File) => {
    setError('');
    try {
      const up = await uploadFile(file, 'vendor');
      setDocs([...docs, { kind: docKind, fileId: up.id, name: up.name }]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const err = (k: string) => fields[k] && <span className="field-error">{fields[k]}</span>;
  const statusPill = v ? { to_verify: ['pill-warn', 'To verify'], verified: ['pill-ok', 'Verified'], blocked: ['pill-bad', 'Blocked'] }[v.status] : null;
  const catOptions: Option[] = [{ id: '', label: 'All other categories' }, ...categories];

  return (
    <form
      className="stack-lg"
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
    >
      <div className="row-between">
        <h2 className="row" style={{ margin: 0, gap: 12 }}>
          {v ? v.legalName : 'New Vendor'} {statusPill && <span className={`pill ${statusPill[0]}`}>{statusPill[1]}</span>}
        </h2>
        {v?.verifiedAt && v.status === 'verified' && <span className="small muted">Verified {formatDate(v.verifiedAt)}</span>}
      </div>

      <section className="card" aria-labelledby="v-who">
        <h3 id="v-who" className="card-title">
          Who They Are
        </h3>
        <div className="field">
          <label htmlFor="v-name">Legal name</label>
          <input id="v-name" className="input" value={f.legalName} onChange={set('legalName')} aria-invalid={Boolean(fields.legalName)} required />
          {err('legalName')}
        </div>
        <div className="fields-grid-3">
          <div className="field">
            <label htmlFor="v-gstin">GSTIN</label>
            <input id="v-gstin" className="input" value={f.gstin} onChange={set('gstin')} maxLength={15} aria-invalid={Boolean(fields.gstin)} style={{ textTransform: 'uppercase' }} />
            {err('gstin')}
          </div>
          <div className="field">
            <label htmlFor="v-pan">PAN</label>
            <input id="v-pan" className="input" value={f.pan} onChange={set('pan')} maxLength={10} aria-invalid={Boolean(fields.pan)} style={{ textTransform: 'uppercase' }} />
            {err('pan')}
          </div>
          <div className="field">
            <label htmlFor="v-entity">Entity type</label>
            <select id="v-entity" className="select" value={f.entityType} onChange={set('entityType')}>
              <option value="company">Company</option>
              <option value="firm">Firm / LLP</option>
              <option value="individual">Individual / HUF</option>
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="v-address">Address</label>
          <textarea id="v-address" className="textarea" value={f.address} onChange={set('address')} rows={2} />
        </div>
        <div className="fields-grid-3">
          <div className="field">
            <label htmlFor="v-contact">Contact name</label>
            <input id="v-contact" className="input" value={f.contactName} onChange={set('contactName')} />
          </div>
          <div className="field">
            <label htmlFor="v-phone">Phone</label>
            <input id="v-phone" className="input" value={f.phone} onChange={set('phone')} inputMode="tel" />
          </div>
          <div className="field">
            <label htmlFor="v-email">Accounts email</label>
            <input id="v-email" className="input" type="email" value={f.accountsEmail} onChange={set('accountsEmail')} aria-invalid={Boolean(fields.accountsEmail)} />
            {err('accountsEmail')}
          </div>
        </div>
        <label className="check">
          <input type="checkbox" checked={f.msme} onChange={set('msme')} /> Registered MSME (pay within 45 days)
        </label>
      </section>

      <section className="card" aria-labelledby="v-bank">
        <h3 id="v-bank" className="card-title">
          Bank Account
        </h3>
        <div className="fields-grid-3">
          <div className="field">
            <label htmlFor="v-holder">Account holder</label>
            <input id="v-holder" className="input" value={f.holder} onChange={set('holder')} autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="v-account">Account number</label>
            <input id="v-account" className="input" value={f.account} onChange={set('account')} inputMode="numeric" autoComplete="off" aria-invalid={Boolean(fields['bank.account'])} />
            {err('bank.account')}
          </div>
          <div className="field">
            <label htmlFor="v-ifsc">IFSC</label>
            <input id="v-ifsc" className="input" value={f.ifsc} onChange={set('ifsc')} maxLength={11} autoComplete="off" aria-invalid={Boolean(fields['bank.ifsc'])} style={{ textTransform: 'uppercase' }} />
            {err('bank.ifsc')}
          </div>
        </div>
        {v?.status === 'verified' && <p className="small muted" style={{ margin: 0 }}>Changing these sends the vendor back for verification.</p>}
      </section>

      <section className="card" aria-labelledby="v-tds">
        <h3 id="v-tds" className="card-title">
          TDS &amp; Terms
        </h3>
        <div className="stack" style={{ gap: 10 }}>
          {tds.map((r, i) => (
            <div key={i} className="row" style={{ alignItems: 'flex-end' }}>
              <div className="field" style={{ flex: '2 1 200px' }}>
                <label htmlFor={`tds-cat-${i}`}>Category</label>
                <Combo
                  id={`tds-cat-${i}`}
                  options={catOptions}
                  value={r.categoryId ?? ''}
                  onChange={(id) => setTds(tds.map((x, j) => (j === i ? { ...x, categoryId: id || null } : x)))}
                />
              </div>
              <div className="field" style={{ flex: '2 1 200px' }}>
                <label htmlFor={`tds-sec-${i}`}>Section</label>
                <select id={`tds-sec-${i}`} className="select" value={r.section} onChange={(e) => setTds(tds.map((x, j) => (j === i ? { ...x, section: e.target.value as TdsSection } : x)))}>
                  {TDS_SECTIONS.map((s) => (
                    <option key={s} value={s}>
                      {TDS_SECTION_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ flex: '0 1 100px' }}>
                <label htmlFor={`tds-rate-${i}`}>Rate %</label>
                <input id={`tds-rate-${i}`} className="input" inputMode="decimal" value={r.section === 'none' ? '0' : r.rate} disabled={r.section === 'none'} onChange={(e) => setTds(tds.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} />
              </div>
              {tds.length > 1 && (
                <button type="button" className="icon-btn" aria-label="Remove this TDS row" onClick={() => setTds(tds.filter((_, j) => j !== i))}>
                  <Icon name="trash" size={18} />
                </button>
              )}
            </div>
          ))}
          <button type="button" className="btn-link" style={{ alignSelf: 'flex-start' }} onClick={() => setTds([...tds, { categoryId: categories[0]?.id ?? null, section: '194J', rate: '10' }])}>
            + Different TDS for a category
          </button>
        </div>
        <div className="fields-grid-3">
          <div className="field">
            <label htmlFor="v-ldc">Lower deduction certificate no.</label>
            <input id="v-ldc" className="input" value={f.ldcNumber} onChange={set('ldcNumber')} />
          </div>
          <div className="field">
            <label htmlFor="v-ldc-rate">LDC rate %</label>
            <input id="v-ldc-rate" className="input" inputMode="decimal" value={f.ldcRate} onChange={set('ldcRate')} disabled={!f.ldcNumber} />
          </div>
          <div className="field">
            <label htmlFor="v-ldc-until">LDC valid until</label>
            <input id="v-ldc-until" className="input" type="date" value={f.ldcUntil} onChange={set('ldcUntil')} disabled={!f.ldcNumber} />
          </div>
        </div>
        <div className="fields-grid">
          <div className="field">
            <label htmlFor="v-terms">Payment terms (days)</label>
            <input id="v-terms" className="input" inputMode="numeric" value={f.termsDays} onChange={set('termsDays')} placeholder="Use the default" />
          </div>
          <div className="field">
            <label htmlFor="v-usual">Usual cost category</label>
            <Combo id="v-usual" options={categories} value={usualCategory} onChange={setUsualCategory} placeholder="Optional" />
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="v-docs">
        <h3 id="v-docs" className="card-title">
          Documents
        </h3>
        {docs.length > 0 && (
          <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 6 }}>
            {docs.map((d) => (
              <li key={d.fileId} className="row-between file-row">
                <a href={`/api/files/${d.fileId}`} target="_blank" rel="noreferrer">
                  <Icon name="file" size={16} /> {DOC_LABELS[d.kind]} · {d.name}
                </a>
                <button type="button" className="icon-btn" aria-label={`Remove ${d.name}`} onClick={() => setDocs(docs.filter((x) => x.fileId !== d.fileId))}>
                  <Icon name="trash" size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="row">
          <select className="select" aria-label="Document type" value={docKind} onChange={(e) => setDocKind(e.target.value as DocKind)} style={{ maxWidth: 200 }}>
            {(Object.keys(DOC_LABELS) as DocKind[]).map((k) => (
              <option key={k} value={k}>
                {DOC_LABELS[k]}
              </option>
            ))}
          </select>
          <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
            <Icon name="upload" size={16} /> Attach
            <input
              type="file"
              hidden
              accept=".pdf,image/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void addDoc(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </section>

      {(error || problems.length > 0) && (
        <div className="notice notice-warn" role="alert">
          <Icon name="alert" size={18} />
          <span>
            {problems.length ? 'To verify this vendor:' : error}
            {problems.length > 0 && (
              <ul style={{ margin: '6px 0 0' }}>
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </span>
        </div>
      )}

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {v && v.status !== 'blocked' && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setStatus('blocked')}>
            Block vendor
          </button>
        )}
        {v?.status === 'blocked' && (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setStatus('to_verify')}>
            Unblock
          </button>
        )}
        <button type="submit" className={`btn ${v?.status === 'verified' ? 'btn-primary' : 'btn-secondary'}`} disabled={busy}>
          Save
        </button>
        {v?.status !== 'blocked' && v?.status !== 'verified' && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => save(true)}>
            <Icon name="check" size={18} /> Save &amp; verify
          </button>
        )}
      </div>
    </form>
  );
}
