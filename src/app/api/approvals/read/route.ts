import { z } from 'zod';
import { isValidId } from '@/models/common';
import { readJson } from '@/lib/http';
import { api } from '@/server/api';
import { readApproval } from '@/server/extraction';
import { readFileFor } from '@/server/files';

export const dynamic = 'force-dynamic';

const input = z.object({ fileId: z.string().refine(isValidId) });

/** Reads an uploaded approval email or PO and returns what it found. */
export const POST = api(async ({ req, actor }) => {
  const { fileId } = await readJson(req, input);
  return readApproval(await readFileFor(actor, fileId));
});
