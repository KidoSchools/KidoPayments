'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Icon } from '@/components/Icon';
import { useToast } from '@/components/Toast';
import { COMPANIES, COMPANY_LABELS } from '@/domain/types';
import { ApiError, apiFetch } from '@/lib/client';

export interface MasterJson {
  _id: string;
  code: string;
  name: string;
  company?: string;
  zohoName?: string;
  type: string;
  status: 'active' | 'archived';
  zohoAccount?: string;
  description?: string;
  otherZohoNames?: string[];
}

type Kind = 'centres' | 'categories';

const TYPES: Record<Kind, { value: string; label: string }[]> = {
  centres: [
    { value: 'centre', label: 'Centre' },
    { value: 'region', label: 'Region' },
    { value: 'head_office', label: 'Head office' },
  ],
  categories: [
    { value: 'operating', label: 'Operating (opex)' },
    { value: 'capital', label: 'Capital (capex)' },
  ],
};

const TEMPLATE: Record<Kind, string> = {
  centres: 'name,code,company,zoho_name,type,status\nABB Bangalore,K-01,Kid-O,ABB (Kido),centre,active\n',
  categories:
    'code,name,zoho_account,other_zoho_names,description,type,status\nRM,Repairs and maintenance,Repairs & Maintenance,Facility Management & repairs; Repairs and Maintenance,"AC servicing, plumbing, electrical repairs, painting",operating,active\n',
};

export function MastersAdmin({ kind, items }: { kind: Kind; items: MasterJson[] }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<MasterJson | 'new' | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [q, setQ] = useState('');
  const [importErrors, setImportErrors] = useState<{ row: number; message: string }[]>([]);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const noun = kind === 'centres' ? 'cost centre' : 'cost category';
  const typeLabel = new Map(TYPES[kind].map((t) => [t.value, t.label]));
  const shown = items.filter(
    (i) => (showArchived || i.status === 'active') && (!q || `${i.code} ${i.name} ${i.zohoName ?? ''} ${i.description ?? ''}`.toLowerCase().includes(q.toLowerCase())),
  );

  const importCsv = async (file: File) => {
    setError('');
    setImportErrors([]);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch<{ added: number; updated: number; errors: { row: number; message: string }[] }>(`/api/masters/${kind}/import`, { body: form });
      if (res.errors.length) {
        setImportErrors(res.errors);
        return;
      }
      toast({ text: `Imported: ${res.added} added, ${res.updated} updated` });
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && Array.isArray((e.details as { errors?: unknown })?.errors)) setImportErrors((e.details as { errors: { row: number; message: string }[] }).errors);
    }
  };

  return (
    <section className="card" aria-labelledby="masters-h">
      <div className="row-between">
        <h2 id="masters-h" className="card-title" style={{ margin: 0 }}>
          {kind === 'centres' ? 'Cost Centres' : 'Cost Categories'}
        </h2>
        <div className="row">
          <button type="button" className="btn btn-secondary" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={18} /> Import CSV
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importCsv(f);
              e.target.value = '';
            }}
          />
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
            <Icon name="plus" size={18} /> Add a {noun}
          </button>
        </div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        CSV columns: {TEMPLATE[kind].split('\n')[0]}.{' '}
        {kind === 'centres'
          ? 'Rows are matched on name, so importing again updates them and codes can change. Company is Kid-O or Amelio; leave it out to take it from the code (K or A). Rename a centre here rather than in a file.'
          : 'Rows are matched on code, so importing again updates them.'}{' '}
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE[kind])}`} download={`${kind}-template.csv`}>
          Download a template
        </a>
      </p>
      {error && (
        <div className="notice notice-warn" role="alert">
          {error}
        </div>
      )}
      {importErrors.length > 0 && (
        <div className="notice notice-warn" role="alert">
          <span>
            Nothing was imported. Fix these rows and try again:
            <ul style={{ margin: '6px 0 0' }}>
              {importErrors.slice(0, 20).map((e) => (
                <li key={`${e.row}-${e.message}`}>
                  Row {e.row}: {e.message}
                </li>
              ))}
            </ul>
          </span>
        </div>
      )}
      <div className="row-between">
        <input className="input" aria-label={`Search ${noun}s`} placeholder="Search name or code" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 280 }} />
        <label className="check">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
        </label>
      </div>
      {shown.length === 0 ? (
        <p className="muted">{items.length === 0 ? `No ${noun}s yet. Add one, or import a CSV.` : 'Nothing matches.'}</p>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Code</th>
                {kind === 'centres' && <th scope="col">Company</th>}
                {kind === 'categories' && <th scope="col">Zoho account</th>}
                <th scope="col">Type</th>
                <th scope="col">Status</th>
                <th scope="col">
                  <span className="sr-only">Edit</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i._id}>
                  <td data-label="Name" className="strong">
                    {i.name}
                    {kind === 'categories' && i.description && <div className="small muted">{i.description}</div>}
                    {kind === 'centres' && i.zohoName && <div className="small muted">Zoho: {i.zohoName}</div>}
                  </td>
                  <td data-label="Code">{i.code || '—'}</td>
                  {kind === 'centres' && <td data-label="Company">{COMPANY_LABELS[i.company as keyof typeof COMPANY_LABELS] ?? '—'}</td>}
                  {kind === 'categories' && (
                    <td data-label="Zoho account">
                      {i.zohoAccount || '—'}
                      {(i.otherZohoNames ?? []).length > 0 && <div className="small muted">Also: {i.otherZohoNames!.join('; ')}</div>}
                    </td>
                  )}
                  <td data-label="Type">{typeLabel.get(i.type) ?? i.type}</td>
                  <td data-label="Status">
                    <span className={`pill ${i.status === 'active' ? 'pill-ok' : 'pill-draft'}`}>{i.status === 'active' ? 'Active' : 'Archived'}</span>
                  </td>
                  <td data-label="Edit">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(i)} aria-label={`Edit ${i.name}`}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <MasterDialog kind={kind} item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function MasterDialog({ kind, item, onClose }: { kind: Kind; item: MasterJson | null; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [code, setCode] = useState(item?.code ?? '');
  const [name, setName] = useState(item?.name ?? '');
  const [company, setCompany] = useState(item?.company ?? '');
  const [zohoName, setZohoName] = useState(item?.zohoName ?? '');
  const [type, setType] = useState(item?.type ?? TYPES[kind][0].value);
  const [zoho, setZoho] = useState(item?.zohoAccount ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [otherNames, setOtherNames] = useState((item?.otherZohoNames ?? []).join('\n'));
  const [status, setStatus] = useState(item?.status ?? 'active');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const noun = kind === 'centres' ? 'Cost Centre' : 'Cost Category';

  const save = async () => {
    setError('');
    setFields({});
    try {
      const json = { code, name, type, status, ...(kind === 'categories' ? { zohoAccount: zoho, description, otherZohoNames: otherNames } : { company, zohoName }) };
      if (item) await apiFetch(`/api/masters/${kind}/${item._id}`, { method: 'PUT', json });
      else await apiFetch(`/api/masters/${kind}`, { json });
      toast({ text: `Saved ${kind === 'centres' ? name.trim() : code.toUpperCase()}` });
      onClose();
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError) setFields(e.fields);
    }
  };

  return (
    <Dialog
      title={item ? `Edit ${noun}` : `Add A ${noun}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="m-name">Name</label>
        <input id="m-name" className="input" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(fields.name)} />
        {fields.name && <span className="field-error">{fields.name}</span>}
      </div>
      {kind === 'centres' && (
        <div className="field">
          <label htmlFor="m-company">Company</label>
          <select id="m-company" className="select" value={company} onChange={(e) => setCompany(e.target.value)} aria-invalid={Boolean(fields.company)}>
            <option value="">From the code (K or A)</option>
            {COMPANIES.map((c) => (
              <option key={c} value={c}>
                {COMPANY_LABELS[c]}
              </option>
            ))}
          </select>
          {fields.company && <span className="field-error">{fields.company}</span>}
        </div>
      )}
      {kind === 'centres' && (
        <div className="field">
          <label htmlFor="m-zoho-name">
            Name in Zoho Books <span className="optional">(optional)</span>
          </label>
          <input id="m-zoho-name" className="input" value={zohoName} onChange={(e) => setZohoName(e.target.value)} aria-invalid={Boolean(fields.zohoName)} placeholder={type === 'head_office' ? 'Corporate' : name} />
          <span className="field-hint">The reporting tag option bills for this centre are tagged with. Leave blank when it’s the same as the name; head offices are Corporate.</span>
          {fields.zohoName && <span className="field-error">{fields.zohoName}</span>}
        </div>
      )}
      <div className="fields-grid">
        <div className="field">
          <label htmlFor="m-code">
            Code {kind === 'centres' && <span className="optional">(optional)</span>}
          </label>
          <input id="m-code" className="input" value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={Boolean(fields.code)} />
          {fields.code && <span className="field-error">{fields.code}</span>}
        </div>
        <div className="field">
          <label htmlFor="m-type">Type</label>
          <select id="m-type" className="select" value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES[kind].map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {kind === 'categories' && (
        <div className="field">
          <label htmlFor="m-zoho">Zoho Books account</label>
          <input id="m-zoho" className="input" value={zoho} onChange={(e) => setZoho(e.target.value)} />
          <span className="field-hint">The account this category posts to in Zoho Books.</span>
        </div>
      )}
      {kind === 'categories' && (
        <div className="field">
          <label htmlFor="m-zoho-other">
            Other Zoho Books names <span className="optional">(optional)</span>
          </label>
          <textarea id="m-zoho-other" className="textarea" rows={2} value={otherNames} onChange={(e) => setOtherNames(e.target.value)} aria-invalid={Boolean(fields.otherZohoNames)} />
          <span className="field-hint">One per line: the same account’s name in the other company’s books, or older names. Past bills booked to these count as this category.</span>
          {fields.otherZohoNames && <span className="field-error">{fields.otherZohoNames}</span>}
        </div>
      )}
      {kind === 'categories' && (
        <div className="field">
          <label htmlFor="m-desc">What goes here</label>
          <textarea id="m-desc" className="textarea" rows={2} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} aria-invalid={Boolean(fields.description)} />
          <span className="field-hint">A line of typical items, e.g. “AC servicing, plumbing, electrical repairs, painting”. Helps the app suggest the right category.</span>
          {fields.description && <span className="field-error">{fields.description}</span>}
        </div>
      )}
      {item && (
        <label className="check">
          <input type="checkbox" checked={status === 'archived'} onChange={(e) => setStatus(e.target.checked ? 'archived' : 'active')} /> Archived (hidden from new bills; old bills keep it)
        </label>
      )}
      {error && (
        <div className="notice notice-warn" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  );
}
