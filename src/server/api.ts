import { NextResponse, type NextRequest } from 'next/server';
import { connectDb } from '@/lib/db';
import { badRequest } from '@/lib/errors';
import { route } from '@/lib/http';
import { requireActor, type Actor } from './context';

export interface ApiContext<P> {
  req: NextRequest;
  actor: Actor;
  params: P;
}

/**
 * Wraps an API route: connects to the database, requires a signed-in active user,
 * turns errors into JSON and returns plain values as JSON.
 */
export function api<P extends Record<string, string> = Record<string, never>>(fn: (ctx: ApiContext<P>) => Promise<unknown>) {
  return route(async (req: NextRequest, context: { params: Promise<P> }) => {
    await connectDb();
    const actor = await requireActor(req);
    const params = (context?.params ? await context.params : {}) as P;
    const result = await fn({ req, actor, params });
    if (result instanceof Response) return result;
    return NextResponse.json(result ?? { ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  });
}

/** Reads one uploaded file from a multipart form. */
export async function formFile(req: Request, field = 'file') {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw badRequest('Send the file as a form upload.');
  }
  const file = form.get(field);
  if (!(file instanceof File)) throw badRequest('Choose a file to upload.');
  return { form, file: { name: file.name, data: Buffer.from(await file.arrayBuffer()) } };
}

export const query = (req: NextRequest) => Object.fromEntries(req.nextUrl.searchParams.entries());
