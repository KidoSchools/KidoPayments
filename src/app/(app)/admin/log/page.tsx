import Link from 'next/link';
import { formatDateTime } from '@/lib/dates';
import { listAudit } from '@/server/audit';
import { pageActor, requireAdminPage } from '@/server/page';

const ENTITIES: Record<string, string> = {
  user: 'People',
  cost_centre: 'Cost centres',
  cost_category: 'Cost categories',
  vendor: 'Vendors',
  approval: 'Approvals',
  bill: 'Bills',
  settings: 'Settings',
  payment: 'Payments',
  learning: 'Category learning',
};

export default async function LogPage({ searchParams }: { searchParams: Promise<{ entity?: string; before?: string }> }) {
  const me = await pageActor();
  requireAdminPage(me);
  const sp = await searchParams;
  const entity = sp.entity && sp.entity in ENTITIES ? sp.entity : undefined;
  const before = sp.before && !Number.isNaN(Date.parse(sp.before)) ? new Date(sp.before) : undefined;
  const rows = await listAudit({ entity, before, limit: 100 });
  const older = rows.length === 100 ? rows[rows.length - 1].createdAt : null;

  return (
    <section className="card" aria-labelledby="log-h">
      <h2 id="log-h" className="card-title">
        Change Log
      </h2>
      <nav className="chips" aria-label="Filter by area">
        <Link href="/admin/log" className="chip" aria-current={!entity ? 'page' : undefined} style={!entity ? { background: 'var(--navy)', color: '#fff' } : undefined}>
          Everything
        </Link>
        {Object.entries(ENTITIES).map(([k, label]) => (
          <Link key={k} href={`/admin/log?entity=${k}`} className="chip" aria-current={entity === k ? 'page' : undefined} style={entity === k ? { background: 'var(--navy)', color: '#fff' } : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <p className="muted">No changes recorded yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">Area</th>
                <th scope="col">What changed</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={String(r._id)}>
                  <td data-label="When" style={{ whiteSpace: 'nowrap' }}>
                    {formatDateTime(r.createdAt)}
                  </td>
                  <td data-label="Who">{r.actorName}</td>
                  <td data-label="Area">{ENTITIES[r.entity as string] ?? r.entity}</td>
                  <td data-label="What">
                    {r.entity === 'bill' && r.entityId ? <Link href={`/bills/${r.entityId}`}>{r.summary}</Link> : r.summary}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {older && (
        <Link className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }} href={`/admin/log?${entity ? `entity=${entity}&` : ''}before=${new Date(older).toISOString()}`}>
          Older changes
        </Link>
      )}
    </section>
  );
}
