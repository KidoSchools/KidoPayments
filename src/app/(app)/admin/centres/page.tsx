import { listMasters } from '@/server/masters';
import { pageActor, plain, requireAdminPage } from '@/server/page';
import { MastersAdmin, type MasterJson } from '../MastersAdmin';

export default async function CentresPage() {
  const me = await pageActor();
  requireAdminPage(me);
  const items = plain(await listMasters('centre')) as unknown as MasterJson[];
  return <MastersAdmin kind="centres" items={items} />;
}
