import { z } from 'zod';
import { isValidId } from '@/models/common';
import { toISODate } from '@/lib/dates';
import { notFound } from '@/lib/errors';
import { jsonBody, readJson } from '@/lib/http';
import { api, query } from '@/server/api';
import { bankUploadFile, markPaid, paymentRunOverview, type markPaidInput } from '@/server/payments';
import { bookBillsInZoho, refreshUtrsFromZoho, runBillIds } from '@/server/zohoBooking';

export const dynamic = 'force-dynamic';

/** GET /api/payments/run?date=YYYY-MM-DD */
export const GET = api<{ action: string }>(async ({ req, actor, params }) => {
  if (params.action !== 'run') throw notFound();
  return paymentRunOverview(actor, query(req).date || null);
});

const bankFileInput = z.object({
  runDate: z.coerce.date(),
  billIds: z.array(z.string().refine(isValidId)).min(1),
});

const runInput = z.object({ runDate: z.coerce.date() });

/** POST bank-file | paid | zoho-book (book the run's bills in Zoho Books) | zoho-utr (read UTRs from Zoho Books) */
export const POST = api<{ action: string }>(async ({ req, actor, params }) => {
  switch (params.action) {
    case 'bank-file': {
      const { runDate, billIds } = await readJson(req, bankFileInput);
      const file = await bankUploadFile(actor, runDate, billIds);
      return new Response(new Uint8Array(file), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="bank-payments-${toISODate(runDate)}.xlsx"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    case 'zoho-book': {
      const { runDate } = await readJson(req, runInput);
      return bookBillsInZoho(actor, await runBillIds(runDate));
    }
    case 'zoho-utr':
      return refreshUtrsFromZoho(actor);
    case 'paid':
      return markPaid(actor, await jsonBody<z.input<typeof markPaidInput>>(req));
    default:
      throw notFound();
  }
});
