import { jsonBody } from '@/lib/http';
import { api } from '@/server/api';
import { deleteDraft, getBillDetail, saveDraft, type BillInput } from '@/server/bills';

export const dynamic = 'force-dynamic';

export const GET = api<{ id: string }>(async ({ actor, params }) => getBillDetail(actor, params.id));

/** Saves the draft (or a sent-back bill being fixed). */
export const PUT = api<{ id: string }>(async ({ req, actor, params }) => saveDraft(actor, await jsonBody<BillInput>(req), params.id));

export const DELETE = api<{ id: string }>(async ({ actor, params }) => {
  await deleteDraft(actor, params.id);
  return { ok: true };
});
