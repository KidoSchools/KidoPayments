import { ROLE_LABELS, ROLES, type Role } from '@/domain/types';
import { User } from '@/models/User';
import { pageActor, requireAdminPage } from '@/server/page';

const CAN: { what: string; roles: Role[] }[] = [
  { what: 'Upload bills and track their own bills', roles: ['requester'] },
  { what: 'Add a new vendor from a bill (Finance verifies it)', roles: ['requester'] },
  { what: 'Approve, send back or reject bills at Level 1', roles: ['approver_l1'] },
  { what: 'Approve bills that need Level 2', roles: ['approver_l2'] },
  { what: 'Change a bill’s cost category while approving', roles: ['approver_l1', 'approver_l2', 'finance'] },
  { what: 'See bills of the people they approve for', roles: ['approver_l1', 'approver_l2'] },
  { what: 'See every submitted bill', roles: ['finance'] },
  { what: 'Run payments, set TDS, download the bank file, record UTRs', roles: ['finance'] },
  { what: 'Add and verify vendors', roles: ['finance', 'admin'] },
  { what: 'Manage people, roles, cost centres and categories', roles: ['admin'] },
  { what: 'Set approval rules and the payment run schedule', roles: ['admin'] },
  { what: 'See the change log', roles: ['admin'] },
];

export default async function RolesPage() {
  const me = await pageActor();
  requireAdminPage(me);
  const counts = new Map(
    (await User.aggregate<{ _id: Role; n: number }>([{ $match: { status: 'active' } }, { $unwind: '$roles' }, { $group: { _id: '$roles', n: { $sum: 1 } } }])).map((c) => [c._id, c.n]),
  );
  return (
    <section className="card" aria-labelledby="roles-h">
      <h2 id="roles-h" className="card-title">
        What Each Role Can Do
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        A person can have more than one role. Nobody can approve their own bill. Set roles under People.
      </p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Can…</th>
              {ROLES.map((r) => (
                <th key={r} scope="col" style={{ textAlign: 'center' }}>
                  {ROLE_LABELS[r]}
                  <div className="small muted" style={{ fontWeight: 400 }}>
                    {counts.get(r) ?? 0} {(counts.get(r) ?? 0) === 1 ? 'person' : 'people'}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {CAN.map((c) => (
              <tr key={c.what}>
                <th scope="row" style={{ background: 'none', fontWeight: 400, whiteSpace: 'normal', color: 'var(--text)' }}>
                  {c.what}
                </th>
                {ROLES.map((r) => (
                  <td key={r} style={{ textAlign: 'center' }}>
                    {c.roles.includes(r) ? <span aria-label="Yes">✓</span> : <span className="sr-only">No</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
