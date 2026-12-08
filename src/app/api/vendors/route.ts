import type { z } from 'zod';
import { canVerifyVendors } from '@/domain/access';
import { jsonBody } from '@/lib/http';
import { api, query } from '@/server/api';
import { addVendorFromBill, listVendors, saveVendor, searchVendorsBrief, type quickVendorInput, type VendorInput } from '@/server/vendors';

export const dynamic = 'force-dynamic';

/** Admin / Finance get the full list; everyone else a brief search for picking a vendor. */
export const GET = api(async ({ req, actor }) => {
  const q = query(req);
  if (!canVerifyVendors(actor) || q.brief) return searchVendorsBrief(q.q ?? '');
  return listVendors({ status: q.status, q: q.q });
});

/** Admin / Finance add a vendor (?verify=1 to verify); a requester adds one from a bill. */
export const POST = api(async ({ req, actor }) => {
  if (!canVerifyVendors(actor)) return addVendorFromBill(actor, await jsonBody<z.input<typeof quickVendorInput>>(req));
  const verify = req.nextUrl.searchParams.get('verify') === '1';
  return saveVendor(actor, await jsonBody<VendorInput>(req), { verify });
});
