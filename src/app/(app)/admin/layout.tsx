import Link from 'next/link';
import { canManageMasters } from '@/domain/access';
import { Icon } from '@/components/Icon';
import { pageActor, requirePageRole } from '@/server/page';
import { countPending } from '@/server/users';
import { countVendorsToVerify } from '@/server/vendors';
import { AdminNav, type AdminLink } from './AdminNav';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const me = await pageActor();
  requirePageRole(me, 'admin', 'finance');
  const isAdmin = canManageMasters(me);
  const [pending, toVerify] = await Promise.all([isAdmin ? countPending() : 0, countVendorsToVerify()]);

  const links: AdminLink[] = isAdmin
    ? [
        { href: '/admin/people', label: 'People', count: pending },
        { href: '/admin/roles', label: 'Roles' },
        { href: '/admin/centres', label: 'Cost centres' },
        { href: '/admin/categories', label: 'Cost categories' },
        { href: '/admin/learning', label: 'Category learning' },
        { href: '/admin/vendors', label: 'Vendors', count: toVerify },
        { href: '/admin/rules', label: 'Approval rules' },
        { href: '/admin/payment-runs', label: 'Payment runs' },
        { href: '/admin/log', label: 'Change log' },
      ]
    : [{ href: '/admin/vendors', label: 'Vendors', count: toVerify }];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{isAdmin ? 'Admin' : 'Vendors'}</h1>
          <p className="page-sub">{isAdmin ? 'People, masters, vendors and the rules Kido Payments runs on.' : 'Verify vendors so their bills can be paid.'}</p>
        </div>
      </div>
      {(pending > 0 || toVerify > 0) && (
        <div className="notice notice-warn" role="status">
          <Icon name="alert" size={18} />
          <span>
            <strong>Needs you:</strong>{' '}
            {pending > 0 && (
              <Link href="/admin/people">
                {pending} {pending === 1 ? 'person is' : 'people are'} waiting for access
              </Link>
            )}
            {pending > 0 && toVerify > 0 && ' · '}
            {toVerify > 0 && (
              <Link href="/admin/vendors?status=to_verify">
                {toVerify} {toVerify === 1 ? 'vendor' : 'vendors'} to verify
              </Link>
            )}
          </span>
        </div>
      )}
      <div className="side-layout">
        <AdminNav links={links} />
        <div className="stack-lg" style={{ minWidth: 0 }}>
          {children}
        </div>
      </div>
    </>
  );
}
