import { z } from 'zod';
import { canVerifyVendors } from '@/domain/access';
import { forbidden } from '@/lib/errors';
import { jsonBody, readJson } from '@/lib/http';
import { VENDOR_STATUSES } from '@/models/Vendor';
import { api } from '@/server/api';
import { getVendor, saveVendor, setVendorStatus, type VendorInput } from '@/server/vendors';

export const dynamic = 'force-dynamic';

export const GET = api<{ id: string }>(async ({ actor, params }) => {
  if (!canVerifyVendors(actor)) throw forbidden();
  return getVendor(params.id);
});

export const PUT = api<{ id: string }>(async ({ req, actor, params }) =>
  saveVendor(actor, await jsonBody<VendorInput>(req), { id: params.id, verify: req.nextUrl.searchParams.get('verify') === '1' }),
);

const statusInput = z.object({ status: z.enum(VENDOR_STATUSES) });

export const PATCH = api<{ id: string }>(async ({ req, actor, params }) => setVendorStatus(actor, params.id, (await readJson(req, statusInput)).status));
