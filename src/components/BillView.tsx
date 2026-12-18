import Link from 'next/link';
import { gstOf } from '@/domain/billMath';
import { stateName } from '@/domain/gstStates';
import { COMPANY_LABELS, TDS_SECTION_LABELS, type TdsSection } from '@/domain/types';
import { currentStepIndex, L2_REASON_TEXT, PROGRESS_STEPS, type L2Reason } from '@/domain/workflow';
import { formatDate, formatDateTime } from '@/lib/dates';
import { formatINR } from '@/lib/money';
import type { BillDetailJson } from '@/lib/viewTypes';
import { Confidence } from './Confidence';
import { DocTabs } from './DocTabs';
import { Icon } from './Icon';
import { Money } from './Money';
import { UsageBar } from './UsageBar';

const ACTION_TEXT: Record<string, string> = {
  created: 'Started the bill',
  submitted: 'Submitted for approval',
  resubmitted: 'Fixed and resubmitted',
  withdrawn: 'Withdrew the bill',
  approved_l1: 'Approved at Level 1',
  approved_l2: 'Approved at Level 2',
  send_back: 'Sent back',
  reject: 'Rejected',
  category_changed: 'Changed the cost category',
  scheduled: 'Added to the bank file',
  paid: 'Marked as paid',
};

export function Progress({ d }: { d: BillDetailJson }) {
  const b = d.bill;
  const idx = currentStepIndex(b.status);
  return (
    <section className="card" aria-labelledby="progress-h">
      <h2 id="progress-h" className="card-title">
        Progress
      </h2>
      {b.status === 'rejected' ? (
        <div className="notice notice-warn">This bill was rejected.</div>
      ) : (
        <ol className="steps">
          {PROGRESS_STEPS.map((s, i) => {
            const skipped = i === 2 && !b.needsL2 && idx > 1;
            const cls = skipped ? 'skipped' : i < idx || (i === idx && b.status === 'paid') ? 'done' : i === idx ? 'current' : '';
            return (
              <li key={s} className={`step ${cls}`} aria-current={cls === 'current' ? 'step' : undefined}>
                <span className="bar" />
                <span>
                  {s}
                  {skipped && ' · not needed'}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <details>
        <summary className="small" style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--link)' }}>
          History
        </summary>
        <ol className="stack" style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', gap: 10 }}>
          {[...b.history].reverse().map((h, i) => (
            <li key={i} className="small">
              <strong>{ACTION_TEXT[h.action] ?? h.action}</strong> · {h.byName} · <span className="muted">{formatDateTime(h.at)}</span>
              {h.comment && <div className="muted">“{h.comment}”</div>}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

export function BillDetails({ d }: { d: BillDetailJson }) {
  const b = d.bill;
  const a = b.amounts ?? { base: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
  const read = b.read;
  const rows: [string, string, number | string | null, number | string | null | undefined, string | undefined][] = [
    ['Vendor', 'vendorName', b.vendorName ?? '', read?.vendorName?.value, read?.vendorName?.confidence],
    ['GSTIN', 'gstin', b.gstin ?? '', read?.gstin?.value, read?.gstin?.confidence],
    ['Vendor’s state', 'vendorState', stateName(b.vendorState), read?.vendorState?.value ? stateName(read.vendorState.value) : null, read?.vendorState?.confidence],
    ['Billed to', 'billedTo', b.billedTo ? COMPANY_LABELS[b.billedTo] : 'Not set', read?.billedTo?.value ? COMPANY_LABELS[read.billedTo.value] : null, read?.billedTo?.confidence],
    ['Bill To GSTIN', 'billedToGstin', b.billedToGstin ?? '', read?.billedToGstin?.value, read?.billedToGstin?.confidence],
    ['Invoice number', 'invoiceNo', b.invoiceNo ?? '', read?.invoiceNo?.value, read?.invoiceNo?.confidence],
    ['Invoice date', 'invoiceDate', formatDate(b.invoiceDate), read?.invoiceDate?.value ? formatDate(read.invoiceDate.value) : null, read?.invoiceDate?.confidence],
  ];
  const amounts: [string, 'base' | 'cgst' | 'sgst' | 'igst' | 'total'][] = [
    ['Base', 'base'],
    ['CGST', 'cgst'],
    ['SGST', 'sgst'],
    ['IGST', 'igst'],
    ['Total', 'total'],
  ];
  return (
    <section className="card" aria-labelledby="details-h">
      <h2 id="details-h" className="card-title">
        Bill Details
      </h2>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Submitted</th>
              {read && <th scope="col">Read from the bill</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, key, value, r, conf]) => {
              const edited = read && r != null && String(r).toUpperCase() !== String(value).toUpperCase();
              return (
                <tr key={key}>
                  <th scope="row" style={{ background: 'none', fontWeight: 600 }}>
                    {label}
                  </th>
                  <td style={edited ? { background: 'var(--edit-bg)', color: 'var(--edit-text)' } : undefined} title={edited ? 'Edited by the requester' : undefined}>
                    {value || '—'}
                    {edited && <span className="edited-note"> · Edited</span>}
                  </td>
                  {read && <td className="muted">{r ?? '—'} {conf && r != null && <Confidence level={conf as 'high'} />}</td>}
                </tr>
              );
            })}
            {amounts.map(([label, key]) => {
              const value = a[key] ?? 0;
              const r = read?.[key]?.value;
              const edited = read && r != null && r !== value;
              return (
                <tr key={key}>
                  <th scope="row" style={{ background: 'none', fontWeight: key === 'total' ? 700 : 600 }}>
                    {label}
                  </th>
                  <td className="num" style={edited ? { background: 'var(--edit-bg)', color: 'var(--edit-text)' } : undefined} title={edited ? `Edited · read as ${formatINR(r!)}` : undefined}>
                    {formatINR(value)}
                    {edited && <span className="edited-note"> · Edited</span>}
                  </td>
                  {read && <td className="num muted">{r != null ? formatINR(r) : '—'}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {d.checks.totalEdited && <div className="notice notice-info">The requester changed the bill total from what was read.</div>}
      {b.needsL2 && b.l2Reasons?.length ? <div className="notice notice-info">Needs Level 2: {b.l2Reasons.map((r) => L2_REASON_TEXT[r as L2Reason] ?? r).join(', ')}.</div> : null}
    </section>
  );
}

export function CategoryCentre({ d }: { d: BillDetailJson }) {
  const b = d.bill;
  return (
    <section className="card" aria-labelledby="cc-h">
      <h2 id="cc-h" className="card-title">
        Cost Category &amp; Cost Centre
      </h2>
      <dl className="stat-list">
        <div>
          <dt>Cost category</dt>
          <dd title={b.categoryChangedByName ? `Edited by ${b.categoryChangedByName}` : d.suggestedCategory?.id === d.category?.id ? 'Suggested by System' : undefined}>
            {d.category ? `${d.category.name}` : '—'}
            {b.categoryChangedByName && <span className="edited-note"> · Edited by {b.categoryChangedByName}</span>}
          </dd>
        </div>
        {d.centres.map((c) => (
          <div key={c.id}>
            <dt>
              {c.name} <span className="muted small">{c.code}</span>
            </dt>
            <dd className="num">
              {formatINR(c.amount)} {d.centres.length > 1 && <span className="muted small">({c.pct}%)</span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The bill and its approval email or PO, with a preview; shown at the top right, as on the upload screen. */
export function BillDocuments({ d }: { d: BillDetailJson }) {
  return (
    <section className="card" aria-labelledby="docs-h">
      <h2 id="docs-h" className="card-title">
        The Bill &amp; Documents
      </h2>
      <DocTabs files={documentsOf(d)} />
    </section>
  );
}

function documentsOf(d: BillDetailJson) {
  return [...d.files, ...(d.ledger?.approval.fileIds ?? []).map((id: string, i: number) => ({ id, name: `${d.ledger!.approval.kind === 'po' ? 'PO' : 'Approval email'}${i ? ` ${i + 1}` : ''}`, contentType: 'application/octet-stream', size: 0, isBill: false }))];
}

/** Earlier approval and notes; documents too unless they're shown separately in BillDocuments. */
export function ApprovalNotesDocs({ d, showL1Note, docs = true }: { d: BillDetailJson; showL1Note: boolean; docs?: boolean }) {
  const b = d.bill;
  return (
    <section className="card" aria-labelledby="notes-h">
      <h2 id="notes-h" className="card-title">
        {docs ? <>Earlier Approval, Documents &amp; Notes</> : <>Earlier Approval &amp; Notes</>}
      </h2>
      {d.ledger ? (
        <div className="stack" style={{ gap: 10 }}>
          <div className="row-between small">
            <strong className="strong">
              {d.ledger.approval.kind === 'po' ? 'PO' : 'Email approval'} {d.ledger.approval.ref}
            </strong>
            <span>
              {formatINR(d.ledger.approval.amount)}
              {d.ledger.approval.approvedBy ? ` · ${d.ledger.approval.approvedBy}` : ''}
            </span>
          </div>
          {d.ledger.approval.purpose && <p className="small muted" style={{ margin: 0 }}>{d.ledger.approval.purpose}</p>}
          <UsageBar usage={d.ledger.usage} />
          {d.ledger.usage.overBy > 0 && <div className="notice notice-warn">{formatINR(d.ledger.usage.overBy)} over the approved amount.</div>}
          {d.ledger.bills.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Bill</th>
                    <th>Vendor</th>
                    <th>Status</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {d.ledger.bills.map((x) => (
                    <tr key={x.id}>
                      <td>{x.id === b._id ? <strong>{x.number} (this bill)</strong> : x.number}</td>
                      <td>{x.vendorName}</td>
                      <td>{x.status.replace(/_/g, ' ')}</td>
                      <td className="num">{formatINR(x.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <p className="muted small" style={{ margin: 0 }}>
          No earlier approval or PO.
        </p>
      )}
      {b.overReason && (
        <div className="card-soft small">
          <strong>Why it’s over:</strong> {b.overReason}
        </div>
      )}
      {b.notes && (
        <div className="card-soft small">
          <strong>Requester’s notes:</strong> {b.notes}
        </div>
      )}
      {showL1Note && b.l1Note && (
        <div className="card-soft small">
          <strong>Level 1 note:</strong> {b.l1Note}
        </div>
      )}
      {docs && <DocTabs files={documentsOf(d)} />}
    </section>
  );
}

export function PaymentCard({ d }: { d: BillDetailJson }) {
  const b = d.bill;
  const a = b.amounts ?? { base: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
  const p = b.payment;
  if (!p?.tdsSection && b.status !== 'paid') return null;
  return (
    <section className="card" aria-labelledby="pay-h">
      <h2 id="pay-h" className="card-title">
        Payment
      </h2>
      <dl className="stat-list">
        <div>
          <dt>Bill total</dt>
          <dd>
            <Money paise={a.total} />
          </dd>
        </div>
        <div>
          <dt>GST</dt>
          <dd>
            <Money paise={gstOf({ cgst: a.cgst ?? 0, sgst: a.sgst ?? 0, igst: a.igst ?? 0 })} />
          </dd>
        </div>
        <div>
          <dt>
            TDS {p?.tdsSection && p.tdsSection !== 'none' ? `· ${TDS_SECTION_LABELS[p.tdsSection as TdsSection]} at ${p.tdsRate}%` : ''}
          </dt>
          <dd>
            <Money paise={-(p?.tdsAmount ?? 0)} />
          </dd>
        </div>
        <div>
          <dt>
            <strong>Net payable</strong>
          </dt>
          <dd>
            <Money paise={p?.net ?? a.total} />
          </dd>
        </div>
        {b.dueDate && (
          <div>
            <dt>Due</dt>
            <dd>{formatDate(b.dueDate)}</dd>
          </div>
        )}
        {p?.runDate && (
          <div>
            <dt>Payment run</dt>
            <dd>{formatDate(p.runDate)}</dd>
          </div>
        )}
        {b.status === 'paid' && (
          <>
            <div>
              <dt>Paid on</dt>
              <dd>{formatDate(p?.paidAt)}</dd>
            </div>
            <div>
              <dt>UTR</dt>
              <dd className="num">{p?.utr}</dd>
            </div>
            {p?.paidToAccount && (
              <div>
                <dt>Paid to</dt>
                <dd>
                  {d.vendor?.legalName} · account ending {p.paidToAccount}
                </dd>
              </div>
            )}
          </>
        )}
      </dl>
    </section>
  );
}

export function BillHeaderLine({ d }: { d: BillDetailJson }) {
  const b = d.bill;
  return (
    <p className="page-sub row" style={{ gap: 8 }}>
      <span>
        {b.vendorName || 'Vendor not set'} · <strong className="strong">{formatINR(b.amounts?.total ?? 0)}</strong> · {d.requester}
      </span>
      {b.submittedAt && <span className="muted">· submitted {formatDateTime(b.submittedAt)}</span>}
      <Link href={`/bills/${b._id}`} className="small sr-only">
        <Icon name="file" size={14} /> Open
      </Link>
    </p>
  );
}
