import { z } from 'zod';
import { COMPANIES } from '@/domain/types';
import { readJson } from '@/lib/http';
import { api } from '@/server/api';
import { sendVendorToZoho } from '@/server/vendors';

export const dynamic = 'force-dynamic';

const input = z.object({ company: z.enum(COMPANIES) });

/** Finance sends a verified vendor to one company's Zoho Books (or links it if it's already there). */
export const POST = api<{ id: string }>(async ({ req, actor, params }) => sendVendorToZoho(actor, params.id, (await readJson(req, input)).company));
