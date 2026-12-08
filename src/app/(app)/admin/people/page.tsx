import { listMasters } from '@/server/masters';
import { pageActor, plain, requireAdminPage } from '@/server/page';
import { listPeople } from '@/server/users';
import { PeopleAdmin, type PersonJson } from './PeopleAdmin';

export default async function PeoplePage() {
  const me = await pageActor();
  requireAdminPage(me);
  const [people, centres] = await Promise.all([listPeople(), listMasters('centre', { activeOnly: true })]);
  return (
    <PeopleAdmin
      meId={me.id}
      people={plain(people) as unknown as PersonJson[]}
      centres={centres.map((c) => ({ id: String(c._id), label: c.name, meta: c.code }))}
    />
  );
}
