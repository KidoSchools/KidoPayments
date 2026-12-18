import { api } from '@/server/api';
import { refreshVendorsFromZoho } from '@/server/vendors';

export const dynamic = 'force-dynamic';

/** POST: re-read vendors from Zoho Books and link them (admin / finance). Only reads from Zoho. */
export const POST = api(async ({ actor }) => refreshVendorsFromZoho(actor));
