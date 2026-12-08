import Link from 'next/link';
import { hasRole } from '@/domain/access';
import { BILL_STATUSES, STATUS_LABELS, type BillStatus } from '@/domain/types';
import { Icon } from '@/components/Icon';
import { StatusPill, UrgentPill } from '@/components/StatusPill';
import { formatDate } from '@/lib/dates';
import { formatINR } from '@/lib/money';
import { billCounts, listBills } from '@/server/bills';
import { pageActor } from '@/server/page';

type Search = Record<string, string | string[] | undefined>;
const VIEWS = ['drafts', 'action', 'process', 'paid_month'] as const;
type View = (typeof VIEWS)[number];

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

/** Builds a /bills link that keeps the current filters except the ones changed. */
function hrefWith(sp: Search, change: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (one(v) && k !== 'page') p.set(k, one(v));
  for (const [k, v] of Object.entries(change)) {
    if (v) p.set(k, v);
    else p.delete(k);
  }
  const s = p.toString();
  return s ? `/bills?${s}` : '/bills';
}

export default async function BillsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await pageActor();
  const sp = await searchParams;
  const view = (VIEWS as readonly string[]).includes(one(sp.view)) ? (one(sp.view) as View) : undefined;
  const status = (BILL_STATUSES as readonly string[]).includes(one(sp.status)) ? (one(sp.status) as BillStatus) : undefined;
  const q = one(sp.q).slice(0, 100);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(one(sp.from)) ? one(sp.from) : undefined;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(one(sp.to)) ? one(sp.to) : undefined;
  const mine = one(sp.mine) === '1';
  const page = Math.max(1, Number(one(sp.page)) || 1);

  const [counts, list] = await Promise.all([
    billCounts(me),
    listBills(me, { view, status, q: q || undefined, from, to, mine: mine || undefined, page, pageSize: 20 }),
  ]);
  const seesOthers = hasRole(me, 'finance') || hasRole(me, 'approver_l1') || hasRole(me, 'approver_l2');
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  const isRequester = hasRole(me, 'requester');

  const tiles: { key: View; label: string; count: number; warn?: boolean; show: boolean }[] = [
    { key: 'drafts', label: 'Drafts', count: counts.drafts, show: isRequester },
    { key: 'action', label: 'Action needed', count: counts.actionNeeded, warn: counts.actionNeeded > 0, show: true },
    { key: 'process', label: 'Under process', count: counts.inProcess, show: isRequester },
    { key: 'paid_month', label: 'Paid this month', count: counts.paidThisMonth, show: true },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">All Bills</h1>
          <p className="page-sub">{seesOthers ? 'Bills you raised, and bills you can see as an approver or in Finance.' : 'Every bill you have raised.'}</p>
        </div>
        {isRequester && (
          <Link className="btn btn-primary" href="/upload">
            <Icon name="upload" size={18} /> Upload a bill
          </Link>
        )}
      </div>

      <nav className="tiles" aria-label="Quick filters">
        {tiles
          .filter((t) => t.show)
          .map((t) => (
            <Link key={t.key} href={view === t.key ? hrefWith(sp, { view: undefined }) : hrefWith(sp, { view: t.key, status: undefined })} className={`tile${t.warn ? ' warn' : ''}`} aria-pressed={view === t.key} style={{ textDecoration: 'none' }}>
              <span className="small muted">{t.label}</span>
              <strong>{t.count}</strong>
            </Link>
          ))}
      </nav>

      <form className="card" method="get" action="/bills" role="search" aria-label="Filter bills">
        {view && <input type="hidden" name="view" value={view} />}
        <div className="fields-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
          <div className="field">
            <label htmlFor="f-q">Search</label>
            <input id="f-q" name="q" className="input" defaultValue={q} placeholder="Bill no., vendor, invoice no., GSTIN" />
          </div>
          <div className="field">
            <label htmlFor="f-status">Status</label>
            <select id="f-status" name="status" className="select" defaultValue={status ?? ''}>
              <option value="">Any status</option>
              {BILL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="f-from">Invoice date from</label>
            <input id="f-from" name="from" type="date" className="input" defaultValue={from} />
          </div>
          <div className="field">
            <label htmlFor="f-to">to</label>
            <input id="f-to" name="to" type="date" className="input" defaultValue={to} />
          </div>
        </div>
        <div className="row-between">
          {seesOthers ? (
            <label className="check">
              <input type="checkbox" name="mine" value="1" defaultChecked={mine} /> Only bills I raised
            </label>
          ) : (
            <span />
          )}
          <div className="row">
            <Link href="/bills" className="btn btn-secondary btn-sm">
              Clear
            </Link>
            <button type="submit" className="btn btn-primary btn-sm">
              Apply
            </button>
          </div>
        </div>
      </form>

      {list.rows.length === 0 ? (
        <div className="card" style={{ textAlign: 'center' }}>
          <p className="muted" style={{ margin: 0 }}>
            {list.total === 0 && !view && !status && !q ? 'No bills yet.' : 'No bills match these filters.'}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <caption className="sr-only">Bills, {list.total} in all. Rows that need your action come first.</caption>
            <thead>
              <tr>
                <th scope="col">Bill</th>
                {seesOthers && <th scope="col">Requester</th>}
                <th scope="col">Vendor</th>
                <th scope="col">Invoice</th>
                <th scope="col">Approval / PO</th>
                <th scope="col" className="num">
                  Total
                </th>
                <th scope="col">Status</th>
                <th scope="col">With</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((r) => (
                <tr key={r.id} className={r.actionNeeded ? 'row-action' : undefined}>
                  <td data-label="Bill">
                    <Link href={r.status === 'draft' && r.requesterId === me.id ? `/upload?id=${r.id}` : `/bills/${r.id}`} className="strong">
                      {r.number}
                    </Link>{' '}
                    {r.urgent && <UrgentPill />}
                    {r.actionNeeded && <span className="sr-only"> (needs your action)</span>}
                  </td>
                  {seesOthers && <td data-label="Requester">{r.requester}</td>}
                  <td data-label="Vendor">{r.vendorName || '—'}</td>
                  <td data-label="Invoice">
                    {r.invoiceNo || '—'}
                    {r.invoiceDate && <div className="small muted">{formatDate(r.invoiceDate)}</div>}
                  </td>
                  <td data-label="Approval / PO">{r.approvalRef || '—'}</td>
                  <td data-label="Total" className="num">
                    {r.total != null ? formatINR(r.total) : '—'}
                  </td>
                  <td data-label="Status">
                    <StatusPill status={r.status} />
                  </td>
                  <td data-label="With">{r.inQueueWith}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav className="row-between small" aria-label="Pages">
          <span className="muted">
            Page {list.page} of {pages} · {list.total} bills
          </span>
          <span className="row">
            {list.page > 1 ? (
              <Link className="btn btn-secondary btn-sm" href={`${hrefWith(sp, {})}${hrefWith(sp, {}).includes('?') ? '&' : '?'}page=${list.page - 1}`}>
                Previous
              </Link>
            ) : null}
            {list.page < pages ? (
              <Link className="btn btn-secondary btn-sm" href={`${hrefWith(sp, {})}${hrefWith(sp, {}).includes('?') ? '&' : '?'}page=${list.page + 1}`}>
                Next
              </Link>
            ) : null}
          </span>
        </nav>
      )}
    </>
  );
}
