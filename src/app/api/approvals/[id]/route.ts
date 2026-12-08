import { api } from '@/server/api';
import { getApprovalLedger } from '@/server/approvals';

export const dynamic = 'force-dynamic';

export const GET = api<{ id: string }>(async ({ params }) => getApprovalLedger(params.id));
