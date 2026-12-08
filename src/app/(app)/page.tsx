import Link from 'next/link';
import { Icon, type IconName } from '@/components/Icon';
import { greetingFor } from '@/lib/dates';
import { billCounts } from '@/server/bills';
import { pageActor } from '@/server/page';
import { countPending } from '@/server/users';
import { countVendorsToVerify } from '@/server/vendors';

interface Card {
  title: string;
  icon: IconName;
  on: boolean;
  stats: { label: string; value: number; warn?: boolean }[];
  cta: { label: string; href: string };
  link?: { label: string; href: string };
}

export default async function HomePage() {
  const me = await pageActor();
  const has = (r: (typeof me.roles)[number]) => me.roles.includes(r);
  const counts = await billCounts(me);
  const [pending, vendorsToVerify] = has('admin') || has('finance') ? await Promise.all([countPending(), countVendorsToVerify()]) : [0, 0];

  const cards: Card[] = [
    {
      title: 'Submit A Bill',
      icon: 'upload',
      on: has('requester'),
      stats: [
        { label: 'Drafts', value: counts.drafts },
        { label: 'Sent back to you', value: counts.sentBack, warn: counts.sentBack > 0 },
        { label: 'Under process', value: counts.inProcess },
      ],
      cta: { label: 'Upload a bill', href: '/upload' },
      link: { label: 'All bills', href: '/bills' },
    },
    {
      title: 'Approve Bills',
      icon: 'approve',
      on: has('approver_l1') || has('approver_l2'),
      stats: [
        { label: 'Waiting for your approval', value: counts.waitingForMe },
        { label: 'Urgent', value: counts.urgentForMe, warn: counts.urgentForMe > 0 },
      ],
      cta: { label: 'Review bills', href: '/approvals' },
      link: { label: 'All bills', href: '/bills' },
    },
    {
      title: 'Pay Approved Bills',
      icon: 'pay',
      on: has('finance'),
      stats: [
        { label: 'Scheduled', value: counts.scheduled },
        { label: 'Approved, not scheduled', value: counts.financeWaiting },
        { label: 'Urgent', value: counts.financeUrgent, warn: counts.financeUrgent > 0 },
      ],
      cta: { label: 'Open payment run', href: '/payments' },
      link: { label: `Vendors to verify · ${vendorsToVerify}`, href: '/admin/vendors?status=to_verify' },
    },
    {
      title: 'Set Up Kido Payments',
      icon: 'settings',
      on: has('admin'),
      stats: [
        { label: 'People waiting for a role', value: pending, warn: pending > 0 },
        { label: 'Vendors to verify', value: vendorsToVerify, warn: vendorsToVerify > 0 },
      ],
      cta: { label: 'Open admin', href: '/admin' },
      link: { label: 'Change log', href: '/admin/log' },
    },
  ];

  return (
    <>
      <h1 className="page-title">
        {greetingFor()}, {me.firstName}
      </h1>
      {me.roles.length === 0 && <div className="notice notice-warn">You don’t have a role yet. Ask your admin to set you up.</div>}
      <section aria-label="What you can do" className="home-cards">
        {cards.map((c) =>
          c.on ? (
            <article key={c.title} className="home-card">
              <h2>
                <Icon name={c.icon} size={22} color="var(--navy)" />
                {c.title}
              </h2>
              <dl className="stat-list">
                {c.stats.map((s) => (
                  <div key={s.label}>
                    <dt>{s.label}</dt>
                    <dd className={s.warn ? 'warn' : undefined}>{s.value}</dd>
                  </div>
                ))}
              </dl>
              <div className="actions">
                <Link className="btn btn-primary" href={c.cta.href}>
                  {c.cta.label}
                </Link>
                {c.link && (
                  <Link href={c.link.href} className="small" style={{ fontWeight: 600 }}>
                    {c.link.label}
                  </Link>
                )}
              </div>
            </article>
          ) : (
            <article key={c.title} className="home-card card-off" aria-label={`${c.title}, not available for your role`}>
              <h2 style={{ color: '#999' }}>
                <Icon name={c.icon} size={22} color="#999" />
                {c.title}
              </h2>
              <p className="small muted row" style={{ marginTop: 'auto', marginBottom: 0, gap: 8 }}>
                <Icon name="lock" size={16} color="var(--muted)" />
                Not part of your role. Ask your admin for access.
              </p>
            </article>
          ),
        )}
      </section>
    </>
  );
}
