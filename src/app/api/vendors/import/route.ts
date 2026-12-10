import { api, formFile } from '@/server/api';
import { importVendorsCsv } from '@/server/vendors';

export const dynamic = 'force-dynamic';

/** POST a vendors CSV (admin / finance). */
export const POST = api(async ({ req, actor }) => {
  const { file } = await formFile(req);
  return importVendorsCsv(actor, file.data.toString('utf8'));
});
