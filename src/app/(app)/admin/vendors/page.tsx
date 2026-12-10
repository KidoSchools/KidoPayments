import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { VENDOR_STATUSES } from '@/models/Vendor';
import { pageActor, requirePageRole } from '@/server/page';
import { listVendors, maskAccount } from '@/server/vendors';
import { VendorImport } from './VendorImport';

const STATUS = {
  to_verify: { label: 'To verify', pill: 'pill-warn' },
  verified: { label: 'Verified', pill: 'pill-ok' },
  blocked: { label: 'Blocked', pill: 'pill-bad' },
} as const;

export default async function VendorsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const me = await pageActor();
  requirePageRole(me, 'admin', 'finance');
  const sp = await searchParams;
  const status = (VENDOR_STATUSES as readonly string[]).includes(sp.status ?? '') ? sp.status : undefined;
  const q = (sp.q ?? '').slice(0, 100);
  const vendors = await listVendors({ status, q });

  return (
    <section className="card" aria-labelledby="vendors-h">
      <div className="row-between">
        <h2 id="vendors-h" className="card-title" style={{ margin: 0 }}>
          Vendors
        </h2>
        <Link href="/admin/vendors/new" className="btn btn-primary">
          <Icon name="plus" size={18} /> Add a vendor
        </Link>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Only verified vendors with bank details can go into a payment run. Changing a verified vendor’s bank details sends it back for verification.
      </p>
      <VendorImport />
      <form method="get" action="/admin/vendors" className="row" role="search" aria-label="Filter vendors">
        <input name="q" className="input" aria-label="Search vendors" placeholder="Name or GSTIN" defaultValue={q} style={{ maxWidth: 260 }} />
        <select name="status" className="select" aria-label="Status" defaultValue={status ?? ''} style={{ maxWidth: 180 }}>
          <option value="">Any status</option>
          {VENDOR_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS[s].label}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn-secondary btn-sm">
          Apply
        </button>
      </form>
      {vendors.length === 0 ? (
        <p className="muted">{q || status ? 'No vendors match.' : 'No vendors yet. Add them here, import a CSV, or requesters add them from a bill.'}</p>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th scope="col">Vendor</th>
                <th scope="col">GSTIN / PAN</th>
                <th scope="col">Bank</th>
                <th scope="col">Terms</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {vendors.map((v) => (
                <tr key={String(v._id)} className={v.status === 'to_verify' ? 'row-action' : undefined}>
                  <td data-label="Vendor">
                    <Link href={`/admin/vendors/${String(v._id)}`} className="strong">
                      {v.legalName}
                    </Link>
                    {v.msme && <span className="badge" style={{ marginLeft: 6 }}>MSME</span>}
                  </td>
                  <td data-label="GSTIN / PAN">{v.gstin || v.pan || '—'}</td>
                  <td data-label="Bank">{v.bank?.account ? `${maskAccount(v.bank.account)} · ${v.bank.ifsc}` : <span className="muted">Missing</span>}</td>
                  <td data-label="Terms">{v.termsDays != null ? `${v.termsDays} days` : 'Default'}</td>
                  <td data-label="Status">
                    <span className={`pill ${STATUS[v.status as keyof typeof STATUS].pill}`}>{STATUS[v.status as keyof typeof STATUS].label}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
