import { api } from '@/server/api';
import { refreshVendorDetailsFromZoho } from '@/server/vendors';

export const dynamic = 'force-dynamic';

/** Finance fills a vendor's empty details from Zoho Books. */
export const POST = api<{ id: string }>(async ({ actor, params }) => refreshVendorDetailsFromZoho(actor, params.id));
