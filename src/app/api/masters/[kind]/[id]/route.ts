import { notFound } from '@/lib/errors';
import { api, formFile } from '@/server/api';
import { importMastersCsv, saveMaster } from '@/server/masters';

export const dynamic = 'force-dynamic';

const kindOf = (k: string) => {
  if (k === 'centres') return 'centre' as const;
  if (k === 'categories') return 'category' as const;
  throw notFound();
};

export const PUT = api<{ kind: string; id: string }>(async ({ req, actor, params }) =>
  saveMaster(actor, kindOf(params.kind), await req.json().catch(() => ({})), params.id),
);

/** POST /api/masters/{kind}/import with a CSV file. */
export const POST = api<{ kind: string; id: string }>(async ({ req, actor, params }) => {
  if (params.id !== 'import') throw notFound();
  const { file } = await formFile(req);
  return importMastersCsv(actor, kindOf(params.kind), file.data.toString('utf8'));
});
