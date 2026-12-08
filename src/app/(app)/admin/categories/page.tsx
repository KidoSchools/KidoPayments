import { listMasters } from '@/server/masters';
import { pageActor, plain, requireAdminPage } from '@/server/page';
import { MastersAdmin, type MasterJson } from '../MastersAdmin';

export default async function CategoriesPage() {
  const me = await pageActor();
  requireAdminPage(me);
  const items = plain(await listMasters('category')) as unknown as MasterJson[];
  return <MastersAdmin kind="categories" items={items} />;
}
