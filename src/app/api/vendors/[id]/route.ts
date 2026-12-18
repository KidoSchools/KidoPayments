import { z } from 'zod';
import { canVerifyVendors } from '@/domain/access';
import { jsonBody, readJson } from '@/lib/http';
import { VENDOR_STATUSES } from '@/models/Vendor';
import { api } from '@/server/api';
import { getVendorForDetails, saveVendor, saveVendorDetails, setVendorStatus, type requesterVendorInput, type VendorInput } from '@/server/vendors';

export const dynamic = 'force-dynamic';

/** Finance and admins see any vendor; a requester sees a vendor they're filling in. */
export const GET = api<{ id: string }>(async ({ actor, params }) => getVendorForDetails(actor, params.id));

/** Finance saves (and verifies) a vendor; a requester saves the onboarding form. */
export const PUT = api<{ id: string }>(async ({ req, actor, params }) =>
  canVerifyVendors(actor)
    ? saveVendor(actor, await jsonBody<VendorInput>(req), { id: params.id, verify: req.nextUrl.searchParams.get('verify') === '1' })
    : saveVendorDetails(actor, params.id, await jsonBody<z.input<typeof requesterVendorInput>>(req)),
);

const statusInput = z.object({ status: z.enum(VENDOR_STATUSES) });

export const PATCH = api<{ id: string }>(async ({ req, actor, params }) => setVendorStatus(actor, params.id, (await readJson(req, statusInput)).status));
