'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Combo } from '@/components/Combo';
import { Dialog } from '@/components/Dialog';
import { Icon } from '@/components/Icon';
import { useToast } from '@/components/Toast';
import { ROLE_LABELS, ROLES, type Role } from '@/domain/types';
import { ApiError, apiFetch } from '@/lib/client';
import { formatDateTime } from '@/lib/dates';
import type { Option } from '@/lib/viewTypes';

export interface PersonJson {
  _id: string;
  email: string;
  name: string;
  status: 'pending' | 'active' | 'disabled';
  roles: Role[];
  baseCostCentreId?: string;
  l1ApproverId?: string;
  l2ApproverId?: string;
  lastSignInAt?: string;
  createdAt?: string;
}

const STATUS_TEXT = { pending: 'Waiting for access', active: 'Active', disabled: 'Disabled' } as const;
const STATUS_PILL = { pending: 'pill-warn', active: 'pill-ok', disabled: 'pill-draft' } as const;

export function PeopleAdmin({ meId, people, centres }: { meId: string; people: PersonJson[]; centres: Option[] }) {
  const [editing, setEditing] = useState<PersonJson | 'new' | null>(null);
  const [q, setQ] = useState('');
  const centreName = new Map(centres.map((c) => [c.id, c.label]));
  const personName = new Map(people.map((p) => [p._id, p.name]));
  const shown = people.filter((p) => !q || `${p.name} ${p.email}`.toLowerCase().includes(q.toLowerCase()));
  const pending = shown.filter((p) => p.status === 'pending');
  const rest = shown.filter((p) => p.status !== 'pending');

  return (
    <section className="card" aria-labelledby="people-h">
      <div className="row-between">
        <h2 id="people-h" className="card-title" style={{ margin: 0 }}>
          People
        </h2>
        <div className="row">
          <input className="input" aria-label="Search people" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
            <Icon name="plus" size={18} /> Add a person
          </button>
        </div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        People sign in with their Kido Google account. Anyone who signs in without being set up shows here as waiting, until you give them a role.
      </p>

      {pending.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          <h3 className="small strong" style={{ margin: 0 }}>
            Waiting for access
          </h3>
          {pending.map((p) => (
            <div key={p._id} className="card-soft row-between">
              <span>
                <strong>{p.name}</strong> <span className="muted small">{p.email}</span>
                <br />
                <span className="small muted">Asked {formatDateTime(p.createdAt)}</span>
              </span>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing(p)}>
                Give access
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="table-wrap">
        <table className="table table-cards">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Roles</th>
              <th scope="col">Base centre</th>
              <th scope="col">Approvers (L1 / L2)</th>
              <th scope="col">Status</th>
              <th scope="col">
                <span className="sr-only">Edit</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rest.map((p) => (
              <tr key={p._id}>
                <td data-label="Name">
                  <strong>{p.name}</strong>
                  {p._id === meId && <span className="small muted"> (you)</span>}
                  <div className="small muted">{p.email}</div>
                </td>
                <td data-label="Roles">{p.roles.map((r) => ROLE_LABELS[r]).join(', ') || '—'}</td>
                <td data-label="Base centre">{(p.baseCostCentreId && centreName.get(p.baseCostCentreId)) || '—'}</td>
                <td data-label="Approvers">
                  {p.roles.includes('requester') ? `${personName.get(p.l1ApproverId ?? '') ?? '—'} / ${personName.get(p.l2ApproverId ?? '') ?? '—'}` : '—'}
                </td>
                <td data-label="Status">
                  <span className={`pill ${STATUS_PILL[p.status]}`}>{STATUS_TEXT[p.status]}</span>
                </td>
                <td data-label="Edit">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && <PersonDialog person={editing === 'new' ? null : editing} people={people} centres={centres} onClose={() => setEditing(null)} />}
    </section>
  );
}

function PersonDialog({ person, people, centres, onClose }: { person: PersonJson | null; people: PersonJson[]; centres: Option[]; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [email, setEmail] = useState(person?.email ?? '');
  const [name, setName] = useState(person?.name ?? '');
  const [roles, setRoles] = useState<Role[]>(person?.roles?.length ? person.roles : ['requester']);
  const [centre, setCentre] = useState<string | null>(person?.baseCostCentreId ?? null);
  const [l1, setL1] = useState<string | null>(person?.l1ApproverId ?? null);
  const [l2, setL2] = useState<string | null>(person?.l2ApproverId ?? null);
  const [status, setStatus] = useState<'active' | 'disabled'>(person?.status === 'disabled' ? 'disabled' : 'active');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isRequester = roles.includes('requester');

  const approvers = (role: Role) =>
    people.filter((p) => p.status === 'active' && p.roles.includes(role) && p._id !== person?._id).map((p) => ({ id: p._id, label: p.name, meta: p.email }));

  const save = async () => {
    setBusy(true);
    setError('');
    setFields({});
    try {
      const json = { email, name, roles, baseCostCentreId: centre, l1ApproverId: isRequester ? l1 : null, l2ApproverId: isRequester ? l2 : null, status };
      if (person && person.status !== 'pending') await apiFetch(`/api/people/${person._id}`, { method: 'PUT', json });
      else await apiFetch('/api/people', { json });
      toast({ text: person?.status === 'pending' ? `${name} can now sign in` : person ? `Saved ${name}` : `Added ${name}. They can sign in with Google.` });
      onClose();
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError) setFields(e.fields);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (r: Role) => setRoles(roles.includes(r) ? roles.filter((x) => x !== r) : [...roles, r]);

  return (
    <Dialog
      title={person?.status === 'pending' ? 'Give Access' : person ? 'Edit Person' : 'Add A Person'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
            {person?.status === 'pending' ? 'Give access' : 'Save'}
          </button>
        </>
      }
    >
      <div className="fields-grid">
        <div className="field">
          <label htmlFor="p-name">Name</label>
          <input id="p-name" className="input" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(fields.name)} />
          {fields.name && <span className="field-error">{fields.name}</span>}
        </div>
        <div className="field">
          <label htmlFor="p-email">Google email</label>
          <input id="p-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={Boolean(person)} aria-invalid={Boolean(fields.email)} />
          {fields.email && <span className="field-error">{fields.email}</span>}
        </div>
      </div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="field-label">Roles</legend>
        <div className="chips">
          {ROLES.map((r) => (
            <button key={r} type="button" className="chip" aria-pressed={roles.includes(r)} onClick={() => toggle(r)}>
              {ROLE_LABELS[r]}
            </button>
          ))}
        </div>
        {fields.roles && <span className="field-error">{fields.roles}</span>}
      </fieldset>
      <div className="field">
        <label htmlFor="p-centre">Base cost centre{isRequester ? '' : ' (optional)'}</label>
        <Combo id="p-centre" options={centres} value={centre} onChange={setCentre} invalid={Boolean(fields.baseCostCentreId)} />
        {fields.baseCostCentreId && <span className="field-error">{fields.baseCostCentreId}</span>}
      </div>
      {isRequester && (
        <div className="fields-grid">
          <div className="field">
            <label htmlFor="p-l1">Level 1 approver</label>
            <Combo id="p-l1" options={approvers('approver_l1')} value={l1} onChange={setL1} emptyText="No one has the Approver L1 role yet." invalid={Boolean(fields.l1ApproverId)} />
            {fields.l1ApproverId && <span className="field-error">{fields.l1ApproverId}</span>}
          </div>
          <div className="field">
            <label htmlFor="p-l2">Level 2 approver</label>
            <Combo id="p-l2" options={approvers('approver_l2')} value={l2} onChange={setL2} emptyText="No one has the Approver L2 role yet." invalid={Boolean(fields.l2ApproverId)} />
            {fields.l2ApproverId && <span className="field-error">{fields.l2ApproverId}</span>}
          </div>
        </div>
      )}
      {person && person.status !== 'pending' && (
        <label className="check">
          <input type="checkbox" checked={status === 'disabled'} onChange={(e) => setStatus(e.target.checked ? 'disabled' : 'active')} /> Disable this person (they can’t sign in)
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
