import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** Liveness check for Cloud Run. */
export function GET() {
  return NextResponse.json({ ok: true });
}
