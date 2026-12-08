import { canManageMasters } from '@/domain/access';
import { forbidden } from '@/lib/errors';
import { api, query } from '@/server/api';
import { listAudit } from '@/server/audit';

export const dynamic = 'force-dynamic';

export const GET = api(async ({ req, actor }) => {
  if (!canManageMasters(actor)) throw forbidden();
  const q = query(req);
  return listAudit({ entity: q.entity || undefined, limit: q.limit ? Number(q.limit) : 100, before: q.before ? new Date(q.before) : undefined });
});
