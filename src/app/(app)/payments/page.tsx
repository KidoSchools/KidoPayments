import { canRunPayments } from '@/domain/access';
import { Bill } from '@/models/Bill';
import { isValidId } from '@/models/common';
import { NOT_READY_TEXT, paymentRunOverview } from '@/server/payments';
import { listMasters } from '@/server/masters';
import { pageActor, plain } from '@/server/page';
import { PaymentRun, type RunView } from './PaymentRun';

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ date?: string; bill?: string }> }) {
  const me = await pageActor();
  if (!canRunPayments(me)) {
    return (
      <div className="card">
        <h1 className="page-title">Payment Run</h1>
        <p className="muted">Paying bills is part of the Finance role. Ask your admin for access.</p>
      </div>
    );
  }
  const { date, bill } = await searchParams;
  const valid = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
  // Opened from a bill (or after verifying its vendor): show that bill's payment date.
  const billRun = !valid && bill && isValidId(bill) ? (await Bill.findById(bill).select('payment.runDate').lean())?.payment?.runDate : null;
  const [overview, categories] = await Promise.all([paymentRunOverview(me, valid ?? billRun ?? null), listMasters('category', { activeOnly: true })]);
  const view = plain(overview) as unknown as RunView;
  return (
    <PaymentRun
      key={String(view.selected)}
      view={view}
      focusBill={bill ?? null}
      isAdmin={me.roles.includes('admin')}
      notReadyText={NOT_READY_TEXT}
      categories={categories.map((c) => ({ id: String(c._id), label: c.name, meta: c.code }))}
    />
  );
}
