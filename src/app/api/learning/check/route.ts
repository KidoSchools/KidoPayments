import { jsonBody } from '@/lib/http';
import { api } from '@/server/api';
import { checkAccuracy } from '@/server/learning';

export const dynamic = 'force-dynamic';
// Trying the AI on a sample makes one Gemini call per bill.
export const maxDuration = 300;

/** Tests the suggestion on the most recent 20% of past bills (admin). */
export const POST = api(async ({ req, actor }) => checkAccuracy(actor, await jsonBody<{ aiSample?: number }>(req).catch(() => ({}))));
