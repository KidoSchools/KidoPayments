import { z } from 'zod';
import { notFound } from '@/lib/errors';
import { jsonBody, readJson } from '@/lib/http';
import { api } from '@/server/api';
import { decideBill, extractBill, submitBill, withdrawBill, type decisionInput } from '@/server/bills';
import { updatePayment, type paymentEdit } from '@/server/payments';

export const dynamic = 'force-dynamic';

const withdrawInput = z.object({ reason: z.string().trim().max(1000).default('') });

/** Bill actions: extract, submit, withdraw, decision, payment. */
export const POST = api<{ id: string; action: string }>(async ({ req, actor, params }) => {
  switch (params.action) {
    case 'extract':
      return extractBill(actor, params.id);
    case 'submit':
      return submitBill(actor, params.id);
    case 'withdraw':
      return withdrawBill(actor, params.id, (await readJson(req, withdrawInput)).reason);
    case 'decision':
      return decideBill(actor, params.id, await jsonBody<z.input<typeof decisionInput>>(req));
    case 'payment':
      return updatePayment(actor, params.id, await jsonBody<z.input<typeof paymentEdit>>(req));
    default:
      throw notFound();
  }
});
