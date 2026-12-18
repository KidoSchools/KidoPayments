import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApprovalNotesDocs, BillDetails, BillDocuments, BillHeaderLine, CategoryCentre, PaymentCard, Progress } from '@/components/BillView';
import { DecisionPanel } from '@/components/DecisionPanel';
import { Icon } from '@/components/Icon';
import { StatusPill, UrgentPill } from '@/components/StatusPill';
import type { BillDetailJson } from '@/lib/viewTypes';
import { getBillDetail } from '@/server/bills';
import { listMasters } from '@/server/masters';
import { pageActor, plain } from '@/server/page';
import { FinanceEditBill } from './FinanceEditBill';
import { RejectedActions } from './RejectedActions';
import { WithdrawButton } from './WithdrawButton';

/** Ends a note with a full stop so the sentence after it reads right. */
const sentence = (s?: string) => (s ? (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`) : '');

export default async function BillPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await pageActor();
  const { id } = await params;
  const raw = await getBillDetail(me, id).catch(() => null);
  if (!raw) notFound();
  const d = plain(raw) as unknown as BillDetailJson;
  const b = d.bill;
  const isRequester = b.requesterId === me.id;
  const categories = d.can.decide || d.can.financeEdit ? (await listMasters('category', { activeOnly: true })).map((c) => ({ id: String(c._id), label: c.name, meta: c.code })) : [];
  const centres = d.can.financeEdit ? (await listMasters('centre', { activeOnly: true })).map((c) => ({ id: String(c._id), label: `${c.code} · ${c.name}` })) : [];
  const waitingOn = b.status === 'awaiting_l1' ? d.l1Approver : b.status === 'awaiting_l2' ? d.l2Approver : b.status === 'awaiting_finance' || b.status === 'scheduled' ? 'Finance' : '';

  return (
    <>
      <div className="page-head">
        <div>
          <Link href="/bills" className="back-link">
            <Icon name="back" size={16} /> All bills
          </Link>
          <h1 className="page-title row" style={{ gap: 12 }}>
            {b.number} <StatusPill status={b.status} />
            {b.urgent && <UrgentPill />}
          </h1>
          <BillHeaderLine d={d} />
        </div>
        <div className="row">
          {d.can.edit && (
            <Link className="btn btn-primary" href={`/upload?id=${b._id}`}>
              {b.status === 'sent_back' ? 'Fix and resubmit' : 'Continue editing'}
            </Link>
          )}
          {d.can.withdraw && <WithdrawButton billId={b._id} number={b.number} />}
          {(d.can.reopen || (d.can.copy && b.status === 'rejected')) && <RejectedActions billId={b._id} number={b.number} reopen={d.can.reopen} copy={d.can.copy} />}
          {d.can.financeEdit && <FinanceEditBill bill={b} categories={categories} centres={centres} />}
          {d.can.finance && b.status !== 'paid' && (
            <Link className="btn btn-secondary" href={`/payments?bill=${b._id}`}>
              Open in payment run
            </Link>
          )}
        </div>
      </div>

      {!isRequester && !d.can.decide && waitingOn && (
        <div className="notice notice-info">
          <Icon name="info" size={18} /> You can view this bill. It’s waiting for {waitingOn}.
        </div>
      )}
      {b.status === 'sent_back' && isRequester && (
        <div className="notice notice-warn">
          <Icon name="alert" size={18} />
          <span>
            <strong>Sent back:</strong> {[...b.history].reverse().find((h) => h.action === 'send_back')?.comment}
          </span>
        </div>
      )}

      {b.status === 'rejected' && isRequester && (
        <div className="notice notice-warn">
          <Icon name="alert" size={18} />
          <span>
            <strong>Rejected:</strong> {sentence([...b.history].reverse().find((h) => h.action === 'reject')?.comment) || 'No reason given.'} You can open it again to correct it, or copy it to a new bill.
          </span>
        </div>
      )}
      {d.vendor?.hold && (
        <div className="notice notice-warn">
          <Icon name="alert" size={18} />
          <span>
            <strong>Approved, not in a payment run yet:</strong> {d.vendor.hold}.{' '}
            {d.can.finance ? (
              <Link href={`/admin/vendors/${d.vendor.id}?bill=${b._id}`}>Open the vendor</Link>
            ) : d.vendor.canEditDetails ? (
              <Link href={`/vendors/${d.vendor.id}?bill=${b._id}`}>Add the vendor’s details</Link>
            ) : (
              'Finance is checking the vendor.'
            )}
          </span>
        </div>
      )}
      {!d.vendor?.hold && d.vendor?.canEditDetails && !d.can.finance && b.status !== 'rejected' && (
        <div className="notice notice-info row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="row" style={{ gap: 8 }}>
            <Icon name="info" size={18} />
            <span>
              <strong>New vendor:</strong> {d.vendor.legalName} needs its onboarding details before Finance can pay it
              {d.vendor.missing ? ` (${d.vendor.missing} item${d.vendor.missing === 1 ? '' : 's'} missing)` : ''}. Your bill carries on through approval meanwhile.
            </span>
          </span>
          <Link className="btn btn-secondary btn-sm" href={`/vendors/${d.vendor.id}?bill=${b._id}`}>
            Fill in vendor details
          </Link>
        </div>
      )}

      <Progress d={d} />

      <div className="grid-2">
        <div className="stack-lg">
          <BillDetails d={d} />
          <CategoryCentre d={d} />
          <ApprovalNotesDocs d={d} showL1Note={!isRequester} docs={false} />
        </div>
        <div className="stack-lg">
          <BillDocuments d={d} />
          {d.can.decide && <DecisionPanel key={b._id} billId={b._id} number={b.number} level={b.status === 'awaiting_l2' ? 2 : 1} needsL2={Boolean(b.needsL2)} l2Reasons={b.l2Reasons ?? []} categories={categories} categoryId={b.categoryId ?? null} />}
          <PaymentCard d={d} />
        </div>
      </div>
    </>
  );
}
