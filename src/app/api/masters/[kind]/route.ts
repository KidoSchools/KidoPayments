import { notFound } from '@/lib/errors';
import { api, query } from '@/server/api';
import { listMasters, saveMaster } from '@/server/masters';

export const dynamic = 'force-dynamic';

const kindOf = (k: string) => {
  if (k === 'centres') return 'centre' as const;
  if (k === 'categories') return 'category' as const;
  throw notFound();
};

/** Cost centres or categories. Everyone signed in can read active ones (for pickers). */
export const GET = api<{ kind: string }>(async ({ req, actor, params }) => {
  const all = query(req).all === '1' && actor.roles.includes('admin');
  return listMasters(kindOf(params.kind), { activeOnly: !all });
});

export const POST = api<{ kind: string }>(async ({ req, actor, params }) => saveMaster(actor, kindOf(params.kind), await req.json().catch(() => ({}))));
