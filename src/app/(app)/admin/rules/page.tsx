import { pageActor, requireAdminPage } from '@/server/page';
import { getSettings } from '@/server/settings';
import { RulesForm } from './RulesForm';

export default async function RulesPage() {
  const me = await pageActor();
  requireAdminPage(me);
  const { rules } = await getSettings();
  return <RulesForm rules={rules} />;
}
