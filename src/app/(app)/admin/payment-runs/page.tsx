import { upcomingRunDates } from '@/domain/paymentRuns';
import { todayIST } from '@/lib/dates';
import { pageActor, plain, requireAdminPage } from '@/server/page';
import { getSettings } from '@/server/settings';
import { ScheduleForm, type ScheduleJson } from './ScheduleForm';

export default async function PaymentRunsPage() {
  const me = await pageActor();
  requireAdminPage(me);
  const s = await getSettings();
  const upcoming = upcomingRunDates(s.schedule, todayIST(), 120).slice(0, 10);
  return (
    <ScheduleForm
      schedule={plain({ ...s.schedule, cutOffDays: s.cutOffDays, defaultTermsDays: s.defaultTermsDays }) as unknown as ScheduleJson}
      upcoming={plain(upcoming) as unknown as string[]}
    />
  );
}
