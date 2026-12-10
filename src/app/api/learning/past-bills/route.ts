import { api, formFile } from '@/server/api';
import { importPastBills } from '@/server/learning';

export const dynamic = 'force-dynamic';

/** POST a past-bills CSV. Checks it; with ?save=1 also replaces the earlier import (admin). */
export const POST = api(async ({ req, actor }) => {
  const { file } = await formFile(req);
  return importPastBills(actor, file.data.toString('utf8'), { save: req.nextUrl.searchParams.get('save') === '1' });
});
