import { STATUS_LABELS, type BillStatus } from '@/domain/types';

const TONE: Record<BillStatus, string> = {
  draft: 'pill-draft',
  sent_back: 'pill-warn',
  awaiting_l1: 'pill-wait',
  awaiting_l2: 'pill-wait',
  awaiting_finance: 'pill-wait',
  scheduled: 'pill-wait',
  paid: 'pill-ok',
  rejected: 'pill-bad',
};

export function StatusPill({ status }: { status: BillStatus }) {
  return <span className={`pill ${TONE[status]}`}>{STATUS_LABELS[status]}</span>;
}

export function UrgentPill() {
  return <span className="pill pill-urgent">Urgent</span>;
}
