import { api } from '@/server/api';
import { learnFromEarlierPaidBills } from '@/server/learning';

export const dynamic = 'force-dynamic';

/** Learns from bills paid before learning was added (admin). */
export const POST = api(async ({ actor }) => ({ learned: await learnFromEarlierPaidBills(actor) }));
