import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { config } from '@/lib/config';
import { connectDb } from '@/lib/db';
import { route } from '@/lib/http';
import { refreshUtrsFromZoho } from '@/server/zohoBooking';

export const dynamic = 'force-dynamic';

/** Whether the request carries the job secret (Authorization: Bearer <JOB_SECRET>). */
function fromScheduler(req: NextRequest): boolean {
  const secret = config().JOB_SECRET;
  const sent = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!secret || !sent) return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The daily job: marks bills paid once their payment, with its UTR, is recorded in Zoho Books. */
export const POST = route(async (req: NextRequest) => {
  if (!fromScheduler(req)) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 });
  await connectDb();
  const r = await refreshUtrsFromZoho(null);
  return NextResponse.json(
    {
      checked: r.checked,
      paid: r.paid.length,
      noUtr: r.noUtr.length,
      partly: r.partly.length,
      failed: r.failed.length,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});
