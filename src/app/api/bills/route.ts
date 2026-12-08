import { jsonBody } from '@/lib/http';
import { api, query } from '@/server/api';
import { listBills, saveDraft, type BillInput } from '@/server/bills';

export const dynamic = 'force-dynamic';

export const GET = api(async ({ req, actor }) => listBills(actor, query(req)));

/** Creates a draft bill. The service validates the body. */
export const POST = api(async ({ req, actor }) => saveDraft(actor, await jsonBody<BillInput>(req)));
