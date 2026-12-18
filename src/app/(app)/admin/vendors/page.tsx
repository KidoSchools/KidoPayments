import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { VENDOR_STATUSES } from '@/models/Vendor';
import { pageActor, requirePageRole } from '@/server/page';
import { COMPANY_SHORT } from '@/domain/billedTo';
import { countVendors, listVendors, maskAccount, zohoVendorStatus } from '@/server/vendors';
import { VendorImport } from './VendorImport';
import { ZohoRefresh } from './ZohoRefresh';

const STATUS = {
  to_verify: { label: 'To verify', pill: 'pill-warn' },
  verified: { label: 'Verified', pill: 'pill-ok' },
  blocked: { label: 'Blocked', pill: 'pill-bad' },
} as const;

export default async function VendorsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const me = await pageActor();
  requirePageRole(me, 'admin', 'finance');
  const sp = await searchParams;
  // With no filter chosen, show the vendors bills are waiting on (there can be thousands from Zoho).
  const status = sp.status === 'all' ? undefined : sp.status === undefined ? 'needed' : sp.status === 'needed' || (VENDOR_STATUSES as readonly string[]).includes(sp.status) ? sp.status : undefined;
  const q = (sp.q ?? '').slice(0, 100);
  const [vendors, zoho, total] = await Promise.all([listVendors({ status: q && sp.status === undefined ? undefined : status, q }), zohoVendorStatus(), countVendors({ status })]);

  return (
    <section className="card" aria-labelledby="vendors-h">
      <div className="row-between">
        <h2 id="vendors-h" className="card-title" style={{ margin: 0 }}>
          Vendors
        </h2>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <ZohoRefresh connected={zoho.connected.length > 0} checkedAt={zoho.checkedAt ? zoho.checkedAt.toISOString() : null} />
          <Link href="/admin/vendors/new" className="btn btn-primary">
            <Icon name="plus" size={18} /> Add a vendor
          </Link>
        </div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Only verified vendors with bank details can go into a payment run{zoho.connected.length ? ', and only once they’re in the billed-to company’s Zoho Books' : ''}. Set the vendor’s TDS when you verify it; it’s then applied to its bills. Changing a verified vendor’s bank details sends it back for verification.{zoho.connected.length ? ' Refreshing from Zoho adds vendors that are only in Zoho and fills in empty details for vendors that bills are waiting on.' : ''}
      </p>
      <VendorImport />
      <form method="get" action="/admin/vendors" className="row" role="search" aria-label="Filter vendors">
        <input name="q" className="input" aria-label="Search vendors" placeholder="Name or GSTIN" defaultValue={q} style={{ maxWidth: 260 }} />
        <select name="status" className="select" aria-label="Status" defaultValue={status ?? 'all'} style={{ maxWidth: 220 }}>
          <option value="needed">Bills waiting on them</option>
          <option value="all">Any status</option>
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
      {vendors.length > 0 && total > vendors.length && !q && (
        <p className="small muted" style={{ margin: 0 }}>
          Showing the first {vendors.length} of {total}. Search by name, GSTIN or PAN to find others.
        </p>
      )}
      {vendors.length === 0 ? (
        <p className="muted">{status === 'needed' && !q ? 'No bills are waiting on a vendor to be verified.' : q || status ? 'No vendors match.' : 'No vendors yet. Add them here, import a CSV, refresh from Zoho, or requesters add them from a bill.'}</p>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th scope="col">Vendor</th>
                <th scope="col">GSTIN / PAN</th>
                <th scope="col">Bank</th>
                <th scope="col">Terms</th>
                {zoho.connected.length > 0 && <th scope="col">Zoho Books</th>}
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
                  {zoho.connected.length > 0 && (
                    <td data-label="Zoho Books">
                      {!v.zoho?.checkedAt ? (
                        <span className="muted">Not checked</span>
                      ) : (
                        zoho.connected.map((c) => (
                          <span key={c} className={`pill ${v.zoho?.[c]?.contactId ? 'pill-ok' : 'pill-warn'}`} style={{ marginRight: 4 }} title={v.zoho?.[c]?.name ? `In Zoho as ${v.zoho[c].name}` : `Not in ${COMPANY_SHORT[c]}’s Zoho Books`}>
                            {COMPANY_SHORT[c]} {v.zoho?.[c]?.contactId ? '✓' : '–'}
                          </span>
                        ))
                      )}
                    </td>
                  )}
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
