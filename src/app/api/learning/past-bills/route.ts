import { api, formFiles } from '@/server/api';
import { importPastBills } from '@/server/learning';

export const dynamic = 'force-dynamic';

/** POST one or more past-bills files. Checks them; with ?save=1 also replaces the earlier import (admin). */
export const POST = api(async ({ req, actor }) => importPastBills(actor, await formFiles(req), { save: req.nextUrl.searchParams.get('save') === '1' }));
