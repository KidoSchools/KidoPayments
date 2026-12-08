import { z } from 'zod';
import { jsonBody } from '@/lib/http';
import { api, query } from '@/server/api';
import { createApproval, listApprovals, type ApprovalInput } from '@/server/approvals';

export const dynamic = 'force-dynamic';

const listQuery = z.object({
  kind: z.enum(['email', 'po']).optional(),
  q: z.string().max(100).optional(),
  billId: z.string().optional(),
  total: z.coerce.number().int().min(0).optional(),
});

/** Open email approvals and POs, with usage worked out for the bill being edited. */
export const GET = api(async ({ req }) => {
  const q = listQuery.parse(query(req));
  return listApprovals({ kind: q.kind, q: q.q, forBill: q.total !== undefined ? { id: q.billId, total: q.total } : undefined });
});

export const POST = api(async ({ req, actor }) => createApproval(actor, await jsonBody<ApprovalInput>(req)));
