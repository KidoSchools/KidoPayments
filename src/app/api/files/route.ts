import { z } from 'zod';
import { api, formFile } from '@/server/api';
import { saveUpload } from '@/server/files';

export const dynamic = 'force-dynamic';

const purpose = z.enum(['bill', 'document', 'approval', 'vendor', 'csv']);

/** Upload a file. Form fields: file, purpose. */
export const POST = api(async ({ req, actor }) => {
  const { form, file } = await formFile(req);
  return saveUpload(actor, file, purpose.parse(form.get('purpose') ?? 'document'));
});
