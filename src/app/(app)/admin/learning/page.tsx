import { isExtractionConfigured } from '@/lib/config';
import { CostCategory } from '@/models/Masters';
import { learningOverview } from '@/server/learning';
import { pageActor, plain, requireAdminPage } from '@/server/page';
import { LearningAdmin } from './LearningAdmin';

export default async function LearningPage() {
  const me = await pageActor();
  requireAdminPage(me);
  const [overview, categories] = await Promise.all([learningOverview(me), CostCategory.find({ status: 'active' }).select('description').lean()]);
  const described = categories.filter((c) => (c.description ?? '').trim()).length;
  return (
    <LearningAdmin
      overview={plain(overview)}
      categories={{ total: categories.length, described }}
      aiReady={isExtractionConfigured()}
    />
  );
}
