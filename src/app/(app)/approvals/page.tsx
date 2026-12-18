import Link from 'next/link';
import { isApprover } from '@/domain/access';
import { ApprovalNotesDocs, BillDetails, BillDocuments, CategoryCentre, Progress } from '@/components/BillView';
import { DecisionPanel } from '@/components/DecisionPanel';
import { Icon } from '@/components/Icon';
import { StatusPill, UrgentPill } from '@/components/StatusPill';
import { formatDateTime } from '@/lib/dates';
import { formatINR } from '@/lib/money';
import type { BillDetailJson } from '@/lib/viewTypes';
import { approvalQueue, getBillDetail } from '@/server/bills';
import { listMasters } from '@/server/masters';
import { pageActor, plain } from '@/server/page';

type Item = Awaited<ReturnType<typeof approvalQueue>>[number];

/** Urgent first, then bills grouped under their approval or PO, then the rest. */
function groupQueue(items: Item[]) {
  const urgent = items.filter((i) => i.urgent);
  const rest = items.filter((i) => !i.urgent);
  const byEnvelope = new Map<string, { title: string; items: Item[] }>();
  const other: Item[] = [];
  for (const i of rest) {
    if (!i.envelope) {
      other.push(i);
      continue;
    }
    const g = byEnvelope.get(i.envelope.id) ?? { title: `${i.envelope.kind === 'po' ? 'PO' : 'Approval'} ${i.envelope.ref}${i.envelope.purpose ? ` · ${i.envelope.purpose}` : ''}`, items: [] };
    g.items.push(i);
    byEnvelope.set(i.envelope.id, g);
  }
  return [...(urgent.length ? [{ title: 'Urgent', items: urgent }] : []), ...byEnvelope.values(), ...(other.length ? [{ title: byEnvelope.size || urgent.length ? 'Other bills' : 'Bills', items: other }] : [])];
}

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const me = await pageActor();
  if (!isApprover(me)) {
    return (
      <div className="card">
        <h1 className="page-title">Approvals</h1>
        <p className="muted">Approving bills is not part of your role. Ask your admin for access.</p>
      </div>
    );
  }
  const { id } = await searchParams;
  const queue = await approvalQueue(me);
  const groups = groupQueue(queue);
  const ordered = groups.flatMap((g) => g.items);
  const selectedId = id && ordered.some((i) => i.id === id) ? id : ordered[0]?.id;
  const idx = ordered.findIndex((i) => i.id === selectedId);
  const next = ordered[idx + 1] ?? ordered[idx - 1];
  const raw = selectedId ? await getBillDetail(me, selectedId).catch(() => null) : null;
  const d = raw ? (plain(raw) as unknown as BillDetailJson) : null;
  const categories = d ? (await listMasters('category', { activeOnly: true })).map((c) => ({ id: String(c._id), label: c.name, meta: c.code })) : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Approvals</h1>
          <p className="page-sub">{queue.length === 0 ? 'Nothing is waiting for you.' : `${queue.length} ${queue.length === 1 ? 'bill is' : 'bills are'} waiting for your decision.`}</p>
        </div>
        <Link href="/bills?view=action" className="btn btn-secondary">
          See in All Bills
        </Link>
      </div>

      {queue.length === 0 ? (
        <div className="card" style={{ textAlign: 'center' }}>
          <Icon name="check" size={28} />
          <p style={{ margin: 0 }}>You’re all caught up.</p>
        </div>
      ) : (
        <div className="side-layout" style={{ gridTemplateColumns: 'minmax(260px, 320px) minmax(0, 1fr)' }}>
          <nav className="queue" aria-label="Bills waiting for you">
            {groups.map((g) => (
              <div key={g.title} className="queue-group">
                <h3>{g.title}</h3>
                <div className="stack" style={{ gap: 8 }}>
                  {g.items.map((i) => (
                    <Link key={i.id} href={`/approvals?id=${i.id}`} className="queue-item" aria-current={i.id === selectedId ? 'true' : undefined}>
                      <span className="row-between">
                        <strong className="strong">{i.number}</strong>
                        <span className="strong">{formatINR(i.total)}</span>
                      </span>
                      <span className="small">{i.vendorName || 'Vendor not set'}</span>
                      <span className="row-between small muted">
                        <span>{i.requester}</span>
                        <span className="row" style={{ gap: 6 }}>
                          {i.status === 'awaiting_l2' && <span className="pill pill-wait">Level 2</span>}
                          {i.urgent && <UrgentPill />}
                        </span>
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </nav>

          {d ? (
            <div className="stack-lg">
              <div className="page-head">
                <div>
                  <h2 className="row" style={{ gap: 12, margin: 0 }}>
                    <Link href={`/bills/${d.bill._id}`}>{d.bill.number}</Link> <StatusPill status={d.bill.status} />
                    {d.bill.urgent && <UrgentPill />}
                  </h2>
                  <p className="page-sub">
                    {d.bill.vendorName} · {d.requester}
                    {d.bill.submittedAt && ` · submitted ${formatDateTime(d.bill.submittedAt)}`}
                  </p>
                </div>
              </div>
              <div className="grid-2">
                <div className="stack-lg">
                  <BillDetails d={d} />
                  <CategoryCentre d={d} />
                  <ApprovalNotesDocs d={d} showL1Note docs={false} />
                </div>
                <div className="stack-lg">
                  <BillDocuments d={d} />
                  {d.can.decide && (
                    <DecisionPanel
                      key={d.bill._id}
                      billId={d.bill._id}
                      number={d.bill.number}
                      level={d.bill.status === 'awaiting_l2' ? 2 : 1}
                      needsL2={Boolean(d.bill.needsL2)}
                      l2Reasons={d.bill.l2Reasons ?? []}
                      categories={categories}
                      categoryId={d.bill.categoryId ?? null}
                      nextHref={next ? `/approvals?id=${next.id}` : '/approvals'}
                    />
                  )}
                  <Progress d={d} />
                </div>
              </div>
            </div>
          ) : (
            <div className="card">
              <p className="muted">This bill is no longer waiting for you.</p>
            </div>
          )}
        </div>
      )}
    </>
  );
}
