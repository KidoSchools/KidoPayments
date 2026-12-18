'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Icon } from '@/components/Icon';
import { StatusPill, UrgentPill } from '@/components/StatusPill';
import { useToast } from '@/components/Toast';
import { COMPANIES, COMPANY_LABELS, TDS_SECTIONS, type BillStatus, type Company } from '@/domain/types';
import { apiFetch, downloadPost } from '@/lib/client';
import { formatDate, formatShortDate } from '@/lib/dates';
import { formatINR } from '@/lib/money';
import type { Option } from '@/lib/viewTypes';

export interface RunRowJson {
  id: string;
  number: string;
  status: BillStatus;
  urgent: boolean;
  vendorId: string | null;
  vendorName: string;
  centre: string;
  dueDate: string | null;
  overdue: boolean;
  category: string;
  categoryChangedBy: string;
  base: number;
  gst: number;
  total: number;
  tdsSet: boolean;
  tdsSection: string;
  tdsRate: number;
  tdsAmount: number;
  net: number;
  utr: string;
  runDate: string | null;
  notReady: string | null;
  billedTo: string | null;
  zohoBooked: boolean;
}

interface BookingResult {
  booked: { billId: string; number: string; differs: boolean; attached: boolean }[];
  held: { billId: string; number: string; message: string; missing: string[] }[];
}

interface UtrResult {
  checked: number;
  paid: { number: string; utr: string }[];
  noUtr: string[];
  partly: string[];
  failed: string[];
}

export interface RunView {
  runDates: { date: string; count: number }[];
  selected: string | null;
  inRun: RunRowJson[];
  notInRun: RunRowJson[];
  summary: { bills: number; base: number; gst: number; tds: number; net: number };
}

/** Hold reasons Finance clears on the vendor's page. */
const VENDOR_REASONS = new Set([
  'vendor_not_verified',
  'bank_missing',
  'vendor_blocked',
  'vendor_not_in_zoho',
]);

const isoDay = (s: string | null) => (s ? s.slice(0, 10) : '');
const todayLocal = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

export function PaymentRun({
  view,
  focusBill,
  notReadyText,
  categories,
  isAdmin,
}: {
  view: RunView;
  focusBill: string | null;
  notReadyText: Record<string, string>;
  categories: Option[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const runDay = isoDay(view.selected);
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(view.inRun.filter((r) => r.status === 'awaiting_finance').map((r) => r.id)),
  );
  const [utrs, setUtrs] = useState<Record<string, string>>(() =>
    Object.fromEntries(view.inRun.map((r) => [r.id, r.utr])),
  );
  const [paidOn, setPaidOn] = useState(todayLocal());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [booking, setBooking] = useState<BookingResult | null>(null);

  const scheduled = view.inRun.filter((r) => r.status === 'scheduled');
  const toBook = scheduled.filter((r) => !r.zohoBooked);
  const booked = scheduled.filter((r) => r.zohoBooked);
  const readyToMark = scheduled.filter((r) => (utrs[r.id] ?? '').trim().length >= 4);
  const pickedRows = view.inRun.filter((r) => picked.has(r.id));
  const pickedNet = pickedRows.reduce((t, r) => t + r.net, 0);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const savePayment = (billId: string, json: Record<string, unknown>, done?: string) =>
    run(async () => {
      await apiFetch(`/api/bills/${billId}/payment`, { json });
      if (done) toast({ text: done });
      router.refresh();
    });

  const bankFile = () =>
    run(async () => {
      await downloadPost(
        '/api/payments/bank-file',
        { runDate: runDay, billIds: [...picked] },
        `bank-payments-${runDay}.xlsx`,
      );
      toast({
        text: `Bank file downloaded for ${picked.size} ${picked.size === 1 ? 'bill' : 'bills'}. Upload it to the bank.`,
      });
      setPicked(new Set());
      router.refresh();
    });

  const bookInZoho = () =>
    run(async () => {
      const res = await apiFetch<BookingResult>('/api/payments/zoho-book', { json: { runDate: runDay } });
      if (res.held.length || res.booked.some((b) => b.differs || !b.attached)) setBooking(res);
      else
        toast({
          text: `${res.booked.length} ${res.booked.length === 1 ? 'bill' : 'bills'} booked in Zoho Books, with the bills attached.`,
        });
      router.refresh();
    });

  const refreshUtr = () =>
    run(async () => {
      const r = await apiFetch<UtrResult>('/api/payments/zoho-utr', { json: {} });
      const notes = [
        r.noUtr.length && `paid in Zoho without a reference number: ${r.noUtr.join(', ')}`,
        r.partly.length && `part paid: ${r.partly.join(', ')}`,
        r.failed.length && `couldn’t read: ${r.failed.join(', ')}`,
      ].filter(Boolean);
      toast({
        text: `${r.paid.length} of ${r.checked} ${r.checked === 1 ? 'bill' : 'bills'} paid in Zoho Books and marked paid${notes.length ? `. Still open: ${notes.join('; ')}` : '.'}`,
      });
      router.refresh();
    });

  const markPaid = () =>
    run(async () => {
      await apiFetch('/api/payments/paid', {
        json: { paidOn, bills: readyToMark.map((r) => ({ billId: r.id, utr: utrs[r.id].trim() })) },
      });
      toast({
        text: `${readyToMark.length} ${readyToMark.length === 1 ? 'bill' : 'bills'} marked paid. Requesters have been told.`,
      });
      setConfirmPaid(false);
      router.refresh();
    });

  const allPickable = view.inRun.filter((r) => r.status === 'awaiting_finance');
  const allPicked = allPickable.length > 0 && allPickable.every((r) => picked.has(r.id));
  const sortedNotIn = useMemo(
    () => [...view.notInRun].sort((a, b) => Number(Boolean(a.notReady)) - Number(Boolean(b.notReady))),
    [view.notInRun],
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Payment Run</h1>
          <p className="page-sub">
            Approved bills grouped by payment date. Download the bank file, book the bills in Zoho Books, then
            refresh the UTRs from Zoho once they’re paid (or type them in).
          </p>
        </div>
        {isAdmin && (
          <Link href="/admin/payment-runs" className="btn btn-secondary">
            Run schedule
          </Link>
        )}
      </div>

      {view.runDates.length > 0 ? (
        <nav className="tabs" aria-label="Payment dates">
          {view.runDates.map((d) => (
            <Link
              key={d.date}
              href={`/payments?date=${isoDay(d.date)}`}
              className="tab"
              aria-current={isoDay(d.date) === runDay ? 'page' : undefined}
              aria-selected={isoDay(d.date) === runDay}
            >
              {formatShortDate(d.date)} <span className="badge">{d.count}</span>
            </Link>
          ))}
        </nav>
      ) : (
        <div className="notice notice-info">
          <Icon name="info" size={18} /> No payment dates are set up. An admin sets the schedule under Admin →
          Payment runs.
        </div>
      )}

      {error && (
        <div className="notice notice-warn" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      <section className="tiles" aria-label={`Run on ${formatDate(view.selected)}`}>
        <div className="tile" style={{ cursor: 'default' }}>
          <span className="small muted">Bills in this run</span>
          <strong>{view.summary.bills}</strong>
        </div>
        <div className="tile" style={{ cursor: 'default' }}>
          <span className="small muted">Base</span>
          <strong>{formatINR(view.summary.base)}</strong>
        </div>
        <div className="tile" style={{ cursor: 'default' }}>
          <span className="small muted">GST</span>
          <strong>{formatINR(view.summary.gst)}</strong>
        </div>
        <div className="tile" style={{ cursor: 'default' }}>
          <span className="small muted">TDS to deduct</span>
          <strong>{formatINR(view.summary.tds)}</strong>
        </div>
        <div className="tile" style={{ cursor: 'default' }}>
          <span className="small muted">Net to pay</span>
          <strong>{formatINR(view.summary.net)}</strong>
        </div>
      </section>

      <section className="card" aria-labelledby="run-h">
        <div className="row-between">
          <h2 id="run-h" className="card-title" style={{ margin: 0 }}>
            Run on {formatDate(view.selected)}
          </h2>
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || picked.size === 0}
              onClick={bankFile}
            >
              <Icon name="download" size={18} /> Download bank file{' '}
              {picked.size > 0 && `(${picked.size} · ${formatINR(pickedNet)})`}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || toBook.length === 0}
              onClick={bookInZoho}
              title="Books the bills in the bank file in Zoho Books, with each bill attached"
            >
              <Icon name="upload" size={18} /> Book in Zoho {toBook.length > 0 && `(${toBook.length})`}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || booked.length === 0}
              onClick={refreshUtr}
              title="Reads the payments recorded in Zoho Books and marks those bills paid with their UTR"
            >
              <Icon name="refresh" size={18} /> Refresh UTR
            </button>
          </div>
        </div>

        {view.inRun.length === 0 ? (
          <p className="muted">No bills are set for this date yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th scope="col">
                    <input
                      type="checkbox"
                      aria-label="Pick every bill not yet in a bank file"
                      checked={allPicked}
                      disabled={allPickable.length === 0}
                      onChange={() =>
                        setPicked(allPicked ? new Set() : new Set(allPickable.map((r) => r.id)))
                      }
                    />
                  </th>
                  <th scope="col">Bill</th>
                  <th scope="col">Vendor</th>
                  <th scope="col">Due</th>
                  <th scope="col">Category</th>
                  <th scope="col" className="num">
                    Total
                  </th>
                  <th scope="col">TDS</th>
                  <th scope="col" className="num">
                    Net
                  </th>
                  <th scope="col">Status / UTR</th>
                </tr>
              </thead>
              <tbody>
                {view.inRun.map((r) => (
                  <tr key={r.id} className={r.id === focusBill ? 'row-action' : undefined}>
                    <td data-label="Pick">
                      {r.status === 'awaiting_finance' ? (
                        <input
                          type="checkbox"
                          aria-label={`Put ${r.number} in the bank file`}
                          checked={picked.has(r.id)}
                          onChange={() => {
                            const n = new Set(picked);
                            if (n.has(r.id)) n.delete(r.id);
                            else n.add(r.id);
                            setPicked(n);
                          }}
                        />
                      ) : (
                        <span className="small muted">In file</span>
                      )}
                    </td>
                    <td data-label="Bill">
                      <Link href={`/bills/${r.id}`} className="strong">
                        {r.number}
                      </Link>{' '}
                      {r.urgent && <UrgentPill />}
                      <div className="small muted">{r.centre}</div>
                    </td>
                    <td data-label="Vendor">{r.vendorName}</td>
                    <td
                      data-label="Due"
                      style={r.overdue ? { color: 'var(--warn-text)', fontWeight: 700 } : undefined}
                    >
                      {formatDate(r.dueDate)}
                      {r.overdue && <div className="small">Overdue</div>}
                    </td>
                    <td data-label="Category">
                      <select
                        className="select"
                        aria-label={`Cost category for ${r.number}`}
                        defaultValue={categories.find((c) => c.label === r.category)?.id ?? ''}
                        disabled={busy || r.status !== 'awaiting_finance'}
                        onChange={(e) =>
                          e.target.value &&
                          savePayment(r.id, { categoryId: e.target.value }, `Category changed on ${r.number}`)
                        }
                        style={{ minWidth: 150 }}
                      >
                        {!r.category && <option value="">Pick…</option>}
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      {r.categoryChangedBy && (
                        <div className="small edited-note">Edited by {r.categoryChangedBy}</div>
                      )}
                    </td>
                    <td className="num" data-label="Total">
                      {formatINR(r.total)}
                    </td>
                    <td data-label="TDS">
                      <TdsCell
                        row={r}
                        disabled={busy || r.status !== 'awaiting_finance'}
                        onSave={(json) => savePayment(r.id, json, `TDS updated on ${r.number}`)}
                      />
                    </td>
                    <td className="num strong" data-label="Net">
                      {formatINR(r.net)}
                    </td>
                    <td data-label="Status / UTR">
                      {r.status === 'scheduled' ? (
                        <>
                          <input
                            className="input"
                            aria-label={`UTR for ${r.number}`}
                            placeholder="UTR"
                            value={utrs[r.id] ?? ''}
                            onChange={(e) => setUtrs({ ...utrs, [r.id]: e.target.value })}
                            style={{ minWidth: 140 }}
                          />
                          <div className="small muted">
                            {r.zohoBooked ? 'In Zoho Books ✓' : 'Not booked in Zoho yet'}
                          </div>
                        </>
                      ) : (
                        <StatusPill status={r.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {scheduled.length > 0 && (
          <div className="row-between">
            <span className="small muted">
              {readyToMark.length} of {scheduled.length} bills in the bank file have a UTR.
            </span>
            <div className="row">
              <label className="small" htmlFor="paid-on">
                Paid on
              </label>
              <input
                id="paid-on"
                type="date"
                className="input"
                value={paidOn}
                onChange={(e) => setPaidOn(e.target.value)}
                style={{ width: 170 }}
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || readyToMark.length === 0}
                onClick={() => setConfirmPaid(true)}
              >
                <Icon name="check" size={18} /> Mark {readyToMark.length || ''} paid
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="notin-h">
        <h2 id="notin-h" className="card-title">
          Not In This Run
        </h2>
        {sortedNotIn.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Every approved bill is in this run.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th scope="col">Bill</th>
                  <th scope="col">Vendor</th>
                  <th scope="col">Due</th>
                  <th scope="col" className="num">
                    Net
                  </th>
                  <th scope="col">Why not</th>
                  <th scope="col">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedNotIn.map((r) => (
                  <tr key={r.id} className={r.id === focusBill ? 'row-action' : undefined}>
                    <td data-label="Bill">
                      <Link href={`/bills/${r.id}`} className="strong">
                        {r.number}
                      </Link>{' '}
                      {r.urgent && <UrgentPill />}
                    </td>
                    <td data-label="Vendor">
                      {r.vendorId && r.notReady ? (
                        <Link href={`/admin/vendors/${r.vendorId}`}>{r.vendorName}</Link>
                      ) : (
                        r.vendorName
                      )}
                    </td>
                    <td data-label="Due">{formatDate(r.dueDate)}</td>
                    <td className="num" data-label="Net">
                      {formatINR(r.net)}
                    </td>
                    <td data-label="Why not">
                      {r.notReady === 'billed_to_missing' ? (
                        <select
                          className="select"
                          aria-label={`Billed to for ${r.number}`}
                          defaultValue=""
                          disabled={busy}
                          onChange={(e) =>
                            e.target.value &&
                            savePayment(
                              r.id,
                              { billedTo: e.target.value },
                              `${r.number}: billed to ${COMPANY_LABELS[e.target.value as Company]}`,
                            )
                          }
                          style={{ maxWidth: 220 }}
                        >
                          <option value="">Set Billed To…</option>
                          {COMPANIES.map((c) => (
                            <option key={c} value={c}>
                              {COMPANY_LABELS[c]}
                            </option>
                          ))}
                        </select>
                      ) : r.notReady && r.vendorId && VENDOR_REASONS.has(r.notReady) ? (
                        <Link
                          href={`/admin/vendors/${r.vendorId}?bill=${r.id}`}
                          className="pill pill-warn pill-link"
                          title="Open the vendor to verify it"
                        >
                          {notReadyText[r.notReady] ?? r.notReady} <span aria-hidden="true">›</span>
                        </Link>
                      ) : r.notReady ? (
                        <span className="pill pill-warn">{notReadyText[r.notReady] ?? r.notReady}</span>
                      ) : r.runDate ? (
                        `In the ${formatDate(r.runDate)} run`
                      ) : (
                        'No payment date'
                      )}
                    </td>
                    <td data-label="Action">
                      {!r.notReady && runDay && r.status === 'awaiting_finance' && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busy}
                          onClick={() =>
                            savePayment(r.id, { runDate: runDay }, `${r.number} added to this run`)
                          }
                        >
                          Add to this run
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {booking && (
        <Dialog
          title="Booked In Zoho Books"
          onClose={() => setBooking(null)}
          footer={
            <button type="button" className="btn btn-primary" onClick={() => setBooking(null)}>
              Done
            </button>
          }
        >
          <p style={{ margin: 0 }}>
            {booking.booked.length} {booking.booked.length === 1 ? 'bill' : 'bills'} booked
            {booking.held.length > 0 && `, ${booking.held.length} held`}.
          </p>
          {booking.held.map((h) => (
            <div key={h.billId} className="notice notice-warn">
              <div>
                <strong>{h.number}:</strong> {h.message}
                {h.missing.length > 0 && (
                  <ul className="small" style={{ margin: '4px 0 0' }}>
                    {h.missing.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ))}
          {booking.booked
            .filter((b) => b.differs || !b.attached)
            .map((b) => (
              <p key={b.billId} className="small" style={{ margin: 0 }}>
                <strong>{b.number}:</strong>{' '}
                {[
                  b.differs &&
                    'Zoho’s total differs from ours by more than ₹1. Check the bill in Zoho Books.',
                  !b.attached && 'The bill file wasn’t attached; attach it in Zoho Books.',
                ]
                  .filter(Boolean)
                  .join(' ')}
              </p>
            ))}
        </Dialog>
      )}

      {confirmPaid && (
        <Dialog
          title="Mark These Bills Paid?"
          onClose={() => setConfirmPaid(false)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmPaid(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={markPaid}>
                Mark paid
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>
            {readyToMark.length} {readyToMark.length === 1 ? 'bill' : 'bills'}, paid on {formatDate(paidOn)},
            total {formatINR(readyToMark.reduce((t, r) => t + r.net, 0))}. Each requester gets an email.
          </p>
          <ul className="small" style={{ margin: 0 }}>
            {readyToMark.map((r) => (
              <li key={r.id}>
                {r.number} · {r.vendorName} · UTR {utrs[r.id]}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}

function TdsCell({
  row,
  disabled,
  onSave,
}: {
  row: RunRowJson;
  disabled: boolean;
  onSave: (json: { tdsSection: string; tdsRate: number }) => void;
}) {
  const [rate, setRate] = useState(String(row.tdsRate));
  return (
    <div className="stack" style={{ gap: 4, minWidth: 130 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <select
          className="select"
          aria-label={`TDS section for ${row.number}`}
          defaultValue={row.tdsSet ? row.tdsSection : ''}
          disabled={disabled}
          onChange={(e) =>
            onSave({ tdsSection: e.target.value, tdsRate: e.target.value === 'none' ? 0 : Number(rate) || 0 })
          }
          style={{ width: 90 }}
        >
          {!row.tdsSet && <option value="">Not set</option>}
          {TDS_SECTIONS.map((s) => (
            <option key={s} value={s}>
              {s === 'none' ? 'None' : s}
            </option>
          ))}
        </select>
        {row.tdsSet && row.tdsSection !== 'none' && (
          <input
            className="input"
            aria-label={`TDS rate for ${row.number}, percent`}
            inputMode="decimal"
            value={rate}
            disabled={disabled}
            onChange={(e) => setRate(e.target.value)}
            onBlur={() =>
              Number(rate) !== row.tdsRate &&
              Number.isFinite(Number(rate)) &&
              onSave({ tdsSection: row.tdsSection, tdsRate: Number(rate) })
            }
            style={{ width: 64 }}
          />
        )}
      </div>
      <span className="small muted">
        {row.tdsSet ? `−${formatINR(row.tdsAmount)}` : 'Set when the vendor is verified'}
      </span>
    </div>
  );
}
