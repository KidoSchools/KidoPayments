'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Combo } from '@/components/Combo';
import { Icon } from '@/components/Icon';
import { useToast } from '@/components/Toast';
import { COMPANY_SHORT } from '@/domain/billedTo';
import { TDS_SECTION_LABELS, TDS_SECTIONS, type Company, type TdsSection } from '@/domain/types';
import { BUSINESS_TYPE_LABELS, onboardingMissing, PAYMENT_TERMS_LABELS, VENDOR_DOC_LABELS, type BusinessType, type PaymentTermsType, type VendorDocKind } from '@/domain/vendorOnboarding';
import { ApiError, apiFetch, uploadFile } from '@/lib/client';
import { formatDate } from '@/lib/dates';
import type { Option } from '@/lib/viewTypes';

type DocKind = VendorDocKind;

export interface VendorJson {
  _id: string;
  legalName: string;
  tradeName?: string;
  businessType?: BusinessType | null;
  natureOfSupply?: string;
  gstin?: string;
  pan?: string;
  entityType?: 'company' | 'firm' | 'individual';
  address?: string;
  city?: string;
  state?: string;
  pin?: string;
  contactName?: string;
  designation?: string;
  phone?: string;
  altContact?: string;
  accountsEmail?: string;
  nameAsPerPan?: string;
  gstRegistered?: boolean | null;
  nameAsPerGst?: string;
  gstState?: string;
  msmeNo?: string;
  tdsRates?: { categoryId: string | null; section: TdsSection; rate: number }[];
  ldc?: { number?: string; rate?: number | null; validUntil?: string | null } | null;
  bank?: { holder?: string; account?: string; ifsc?: string; bankName?: string; branch?: string; branchAddress?: string };
  paymentTermsType?: PaymentTermsType | null;
  termsDays?: number | null;
  billingNameAddress?: string;
  usualCategoryId?: string | null;
  msme?: boolean;
  documents?: { kind: DocKind; fileId: string }[];
  status: 'to_verify' | 'verified' | 'blocked';
  verifiedAt?: string;
  source?: string;
  zoho?: { kido?: { contactId?: string } | null; amelio?: { contactId?: string } | null; detailsAt?: string } | null;
}

interface TdsRow {
  categoryId: string | null;
  section: TdsSection;
  rate: string;
}

/**
 * The vendor onboarding form (sections A–E of Finance's template).
 * - Finance: everything, plus TDS, verify, block and "fill from Zoho".
 * - Requester: sections A–D, payment terms and attachments, for a vendor waiting to be verified.
 */
export function VendorForm({
  vendor,
  categories,
  fileNames,
  mode = 'finance',
  zohoCompanies = [],
  backTo,
}: {
  vendor: VendorJson | null;
  categories: Option[];
  fileNames: Record<string, string>;
  mode?: 'finance' | 'requester';
  /** Companies whose Zoho Books is connected. */
  zohoCompanies?: Company[];
  /** Where to go after verifying (the payment run, when Finance came from a held bill). */
  backTo?: string | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const v = vendor;
  const finance = mode === 'finance';
  const [f, setF] = useState({
    legalName: v?.legalName ?? '',
    tradeName: v?.tradeName ?? '',
    businessType: (v?.businessType ?? '') as BusinessType | '',
    natureOfSupply: v?.natureOfSupply ?? '',
    address: v?.address ?? '',
    city: v?.city ?? '',
    state: v?.state ?? '',
    pin: v?.pin ?? '',
    contactName: v?.contactName ?? '',
    designation: v?.designation ?? '',
    phone: v?.phone ?? '',
    accountsEmail: v?.accountsEmail ?? '',
    altContact: v?.altContact ?? '',
    pan: v?.pan ?? '',
    nameAsPerPan: v?.nameAsPerPan ?? '',
    gstRegistered: v?.gstRegistered == null ? (v?.gstin ? 'yes' : '') : v.gstRegistered ? 'yes' : 'no',
    gstin: v?.gstin ?? '',
    nameAsPerGst: v?.nameAsPerGst ?? '',
    gstState: v?.gstState ?? '',
    msmeNo: v?.msmeNo ?? '',
    msme: Boolean(v?.msme),
    bankName: v?.bank?.bankName ?? '',
    holder: v?.bank?.holder ?? '',
    account: v?.bank?.account ?? '',
    ifsc: v?.bank?.ifsc ?? '',
    branch: v?.bank?.branch ?? '',
    branchAddress: v?.bank?.branchAddress ?? '',
    paymentTermsType: (v?.paymentTermsType ?? '') as PaymentTermsType | '',
    termsDays: v?.termsDays != null ? String(v.termsDays) : '',
    billingNameAddress: v?.billingNameAddress ?? '',
    ldcNumber: v?.ldc?.number ?? '',
    ldcRate: v?.ldc?.rate != null ? String(v.ldc.rate) : '',
    ldcUntil: v?.ldc?.validUntil ? v.ldc.validUntil.slice(0, 10) : '',
  });
  const [usualCategory, setUsualCategory] = useState<string | null>(v?.usualCategoryId ?? null);
  const [tds, setTds] = useState<TdsRow[]>(
    v?.tdsRates?.length ? v.tdsRates.map((r) => ({ categoryId: r.categoryId, section: r.section, rate: String(r.rate) })) : [{ categoryId: null, section: '194C', rate: '2' }],
  );
  const [docs, setDocs] = useState<{ kind: DocKind; fileId: string; name: string }[]>((v?.documents ?? []).map((d) => ({ ...d, name: fileNames[d.fileId] ?? 'Document' })));
  const [docKind, setDocKind] = useState<DocKind>('pan');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });

  const details = () => ({
    legalName: f.legalName,
    tradeName: f.tradeName,
    businessType: f.businessType || null,
    natureOfSupply: f.natureOfSupply,
    address: f.address,
    city: f.city,
    state: f.state,
    pin: f.pin,
    contactName: f.contactName,
    designation: f.designation,
    phone: f.phone,
    accountsEmail: f.accountsEmail,
    altContact: f.altContact,
    pan: f.pan,
    nameAsPerPan: f.nameAsPerPan,
    gstRegistered: f.gstRegistered === '' ? null : f.gstRegistered === 'yes',
    gstin: f.gstRegistered === 'no' ? '' : f.gstin,
    nameAsPerGst: f.gstRegistered === 'no' ? '' : f.nameAsPerGst,
    gstState: f.gstRegistered === 'no' ? '' : f.gstState,
    msmeNo: f.msmeNo,
    msme: f.msme || Boolean(f.msmeNo.trim()),
    entityType: v?.entityType ?? 'company',
    bank: { holder: f.holder, account: f.account, ifsc: f.ifsc, bankName: f.bankName, branch: f.branch, branchAddress: f.branchAddress },
    paymentTermsType: f.paymentTermsType || null,
    termsDays: f.termsDays === '' ? null : Number(f.termsDays),
    billingNameAddress: f.billingNameAddress,
    documents: docs.map((d) => ({ kind: d.kind, fileId: d.fileId })),
  });
  const body = () =>
    finance
      ? {
          ...details(),
          usualCategoryId: usualCategory,
          tdsRates: tds.map((r) => ({ categoryId: r.categoryId, section: r.section, rate: r.section === 'none' ? 0 : Number(r.rate) || 0 })),
          ldc: f.ldcNumber ? { number: f.ldcNumber, rate: f.ldcRate === '' ? null : Number(f.ldcRate), validUntil: f.ldcUntil || null } : null,
        }
      : details();

  const missing = onboardingMissing({ ...details(), termsDays: f.termsDays === '' ? null : Number(f.termsDays) });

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
      if (verify && backTo) router.push(backTo);
      else if (!v) router.replace(`/admin/vendors/${saved._id}`);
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

  const fillFromZoho = async () => {
    if (!v) return;
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch<{ changed: boolean }>(`/api/vendors/${v._id}/zoho`, { method: 'POST' });
      toast({ text: r.changed ? 'Filled in the empty details from Zoho Books' : 'Zoho Books has nothing more for this vendor' });
      // The form holds what was typed; reload to show what Zoho filled in.
      window.location.reload();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const sendToZoho = async (company: Company) => {
    if (!v) return;
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch<{ alreadyThere: boolean }>(`/api/vendors/${v._id}/zoho-send`, { json: { company } });
      toast({ text: r.alreadyThere ? `Already in ${COMPANY_SHORT[company]}’s Zoho Books: linked to it` : `Added to ${COMPANY_SHORT[company]}’s Zoho Books` });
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
  const inZoho = Boolean(v?.zoho?.kido?.contactId || v?.zoho?.amelio?.contactId);
  const notInZoho = zohoCompanies.filter((c) => !v?.zoho?.[c]?.contactId);
  const input = (k: keyof typeof f, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, errKey: string = k) => (
    <div className="field">
      <label htmlFor={`v-${k}`}>{label}</label>
      <input id={`v-${k}`} className="input" value={f[k] as string} onChange={set(k)} aria-invalid={Boolean(fields[errKey])} {...extra} />
      {err(errKey)}
    </div>
  );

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
        <div className="row">
          {v?.verifiedAt && v.status === 'verified' && <span className="small muted">Verified {formatDate(v.verifiedAt)}</span>}
          {finance && v?.status === 'verified' &&
            notInZoho.map((c) => (
              <button key={c} type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => sendToZoho(c)}>
                <Icon name="upload" size={16} /> Send to {COMPANY_SHORT[c]} Zoho
              </button>
            ))}
          {finance && v && zohoCompanies.length > 0 && inZoho && (
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={fillFromZoho}>
              <Icon name="refresh" size={16} /> Fill from Zoho
            </button>
          )}
        </div>
      </div>

      {finance && v && zohoCompanies.length > 0 && (
        <p className="small muted row" style={{ margin: 0, gap: 6 }}>
          Zoho Books:{' '}
          {zohoCompanies.map((c) => (
            <span key={c} className={`pill ${v.zoho?.[c]?.contactId ? 'pill-ok' : 'pill-warn'}`}>
              {COMPANY_SHORT[c]} {v.zoho?.[c]?.contactId ? '✓' : '–'}
            </span>
          ))}
          {v.status !== 'verified' && notInZoho.length > 0 && <span>Verify the vendor to send it to Zoho Books.</span>}
        </p>
      )}
      {!finance && (
        <div className="notice notice-info">
          <Icon name="info" size={18} />
          <span>Fill in what you have now and save; you can come back any time. Your bill carries on through approval meanwhile. Finance checks these details and verifies the vendor before it’s paid.</span>
        </div>
      )}
      {v?.status !== 'verified' && missing.length > 0 && (
        <details className="notice notice-warn">
          <summary>
            <strong>{missing.length} item{missing.length === 1 ? '' : 's'} still missing</strong> from the onboarding form
          </summary>
          <ul style={{ margin: '6px 0 0' }}>
            {missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </details>
      )}

      <section className="card" aria-labelledby="v-a">
        <h3 id="v-a" className="card-title">
          A. Basic Information
        </h3>
        <div className="fields-grid">
          {input('legalName', 'Legal business name *', { required: true })}
          {input('tradeName', 'Trade name (if any)')}
        </div>
        <div className="fields-grid">
          <div className="field">
            <label htmlFor="v-businessType">Type of vendor *</label>
            <select id="v-businessType" className="select" value={f.businessType} onChange={set('businessType')}>
              <option value="">Pick…</option>
              {(Object.keys(BUSINESS_TYPE_LABELS) as BusinessType[]).map((k) => (
                <option key={k} value={k}>
                  {BUSINESS_TYPE_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          {input('natureOfSupply', 'Nature of services / goods *')}
        </div>
        <div className="field">
          <label htmlFor="v-address">Business address *</label>
          <textarea id="v-address" className="textarea" value={f.address} onChange={set('address')} rows={2} />
        </div>
        <div className="fields-grid-3">
          {input('city', 'City *')}
          {input('state', 'State *')}
          {input('pin', 'PIN code *', { inputMode: 'numeric', maxLength: 6 })}
        </div>
      </section>

      <section className="card" aria-labelledby="v-b">
        <h3 id="v-b" className="card-title">
          B. Contact
        </h3>
        <div className="fields-grid-3">
          {input('contactName', 'Contact person *')}
          {input('designation', 'Designation *')}
          {input('phone', 'Mobile number *', { inputMode: 'tel' })}
        </div>
        <div className="fields-grid">
          {input('accountsEmail', 'Email address *', { type: 'email' })}
          {input('altContact', 'Alternate contact *', { placeholder: 'Name and number' })}
        </div>
      </section>

      <section className="card" aria-labelledby="v-c">
        <h3 id="v-c" className="card-title">
          C. Registration
        </h3>
        <div className="fields-grid">
          {input('pan', 'PAN *', { maxLength: 10, style: { textTransform: 'uppercase' } })}
          {input('nameAsPerPan', 'Name as per PAN *')}
        </div>
        <div className="field" style={{ maxWidth: 260 }}>
          <label htmlFor="v-gstRegistered">GST registered? *</label>
          <select id="v-gstRegistered" className="select" value={f.gstRegistered} onChange={set('gstRegistered')}>
            <option value="">Pick…</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </div>
        {f.gstRegistered !== 'no' && (
          <div className="fields-grid-3">
            {input('gstin', 'GSTIN *', { maxLength: 15, style: { textTransform: 'uppercase' } })}
            {input('nameAsPerGst', 'Name as per GSTIN *')}
            {input('gstState', 'GST registered state *')}
          </div>
        )}
        <div className="fields-grid">
          {input('msmeNo', 'MSME / Udyam registration no. (if any)')}
          <label className="check" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}>
            <input type="checkbox" checked={f.msme || Boolean(f.msmeNo.trim())} onChange={set('msme')} /> Registered MSME (pay within 45 days)
          </label>
        </div>
      </section>

      <section className="card" aria-labelledby="v-d">
        <h3 id="v-d" className="card-title">
          D. Bank Account
        </h3>
        <div className="fields-grid-3">
          {input('bankName', 'Bank name *', { autoComplete: 'off' })}
          {input('holder', 'Account holder name *', { autoComplete: 'off' }, 'bank.holder')}
          {input('account', 'Account number *', { inputMode: 'numeric', autoComplete: 'off' }, 'bank.account')}
        </div>
        <div className="fields-grid-3">
          {input('ifsc', 'IFSC *', { maxLength: 11, autoComplete: 'off', style: { textTransform: 'uppercase' } }, 'bank.ifsc')}
          {input('branch', 'Branch name *', { autoComplete: 'off' })}
          {input('branchAddress', 'Branch address *', { autoComplete: 'off' })}
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          Attach a cancelled cheque below so Finance can check these.{v?.status === 'verified' ? ' Changing them sends the vendor back for verification.' : ''}
        </p>
      </section>

      <section className="card" aria-labelledby="v-e">
        <h3 id="v-e" className="card-title">
          E. Payment{finance ? ', TDS' : ''} &amp; Terms
        </h3>
        <div className="fields-grid-3">
          <div className="field">
            <label htmlFor="v-paymentTermsType">Payment terms *</label>
            <select id="v-paymentTermsType" className="select" value={f.paymentTermsType} onChange={set('paymentTermsType')}>
              <option value="">Pick…</option>
              {(Object.keys(PAYMENT_TERMS_LABELS) as PaymentTermsType[]).map((k) => (
                <option key={k} value={k}>
                  {PAYMENT_TERMS_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          {input('termsDays', 'Credit period (days) *', { inputMode: 'numeric', placeholder: finance ? 'Use the default' : '' })}
        </div>
        <div className="field">
          <label htmlFor="v-billingNameAddress">Billing name &amp; address (for invoices) *</label>
          <textarea id="v-billingNameAddress" className="textarea" value={f.billingNameAddress} onChange={set('billingNameAddress')} rows={2} />
        </div>

        {finance ? (
          <>
            <h4 className="small strong" style={{ margin: '8px 0 0' }}>
              TDS (set by Finance; applied to this vendor’s bills when it’s verified)
            </h4>
            <div className="stack" style={{ gap: 10 }}>
              {tds.map((r, i) => (
                <div key={i} className="row" style={{ alignItems: 'flex-end' }}>
                  <div className="field" style={{ flex: '2 1 200px' }}>
                    <label htmlFor={`tds-cat-${i}`}>Category</label>
                    <Combo id={`tds-cat-${i}`} options={catOptions} value={r.categoryId ?? ''} onChange={(id) => setTds(tds.map((x, j) => (j === i ? { ...x, categoryId: id || null } : x)))} />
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
              {input('ldcNumber', 'Lower deduction certificate no.')}
              {input('ldcRate', 'LDC rate %', { inputMode: 'decimal', disabled: !f.ldcNumber })}
              {input('ldcUntil', 'LDC valid until', { type: 'date', disabled: !f.ldcNumber })}
            </div>
            <div className="field" style={{ maxWidth: 400 }}>
              <label htmlFor="v-usual">Usual cost category</label>
              <Combo id="v-usual" options={categories} value={usualCategory} onChange={setUsualCategory} placeholder="Optional" />
            </div>
          </>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            Finance sets the TDS when they verify the vendor.
          </p>
        )}
      </section>

      <section className="card" aria-labelledby="v-docs">
        <h3 id="v-docs" className="card-title">
          Attachments
        </h3>
        <p className="small muted" style={{ margin: 0 }}>
          Needed: PAN card, GST certificate (if registered) and a cancelled cheque. Also useful: the vendor’s quotation and the signed onboarding form.
        </p>
        {docs.length > 0 && (
          <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 6 }}>
            {docs.map((d) => (
              <li key={d.fileId} className="row-between file-row">
                <a href={`/api/files/${d.fileId}`} target="_blank" rel="noreferrer">
                  <Icon name="file" size={16} /> {VENDOR_DOC_LABELS[d.kind] ?? 'Document'} · {d.name}
                </a>
                <button type="button" className="icon-btn" aria-label={`Remove ${d.name}`} onClick={() => setDocs(docs.filter((x) => x.fileId !== d.fileId))}>
                  <Icon name="trash" size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="row">
          <select className="select" aria-label="Document type" value={docKind} onChange={(e) => setDocKind(e.target.value as DocKind)} style={{ maxWidth: 240 }}>
            {(Object.keys(VENDOR_DOC_LABELS) as DocKind[]).map((k) => (
              <option key={k} value={k}>
                {VENDOR_DOC_LABELS[k]}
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
        {finance && v && v.status !== 'blocked' && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setStatus('blocked')}>
            Block vendor
          </button>
        )}
        {finance && v?.status === 'blocked' && (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setStatus('to_verify')}>
            Unblock
          </button>
        )}
        <button type="submit" className={`btn ${!finance || v?.status === 'verified' ? 'btn-primary' : 'btn-secondary'}`} disabled={busy}>
          {finance ? 'Save' : 'Save details'}
        </button>
        {finance && v?.status !== 'blocked' && v?.status !== 'verified' && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => save(true)}>
            <Icon name="check" size={18} /> Save &amp; verify
          </button>
        )}
      </div>
    </form>
  );
}
