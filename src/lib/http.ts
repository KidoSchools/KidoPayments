import { NextResponse } from 'next/server';
import { ZodError, type ZodType } from 'zod';
import { AppError, badRequest } from './errors';
import { logError } from './log';

/** Wraps a route handler: turns AppError / ZodError into JSON responses and hides unexpected errors. */
export function route<A extends unknown[]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export function errorResponse(err: unknown): Response {
  if (err instanceof AppError) {
    return NextResponse.json({ error: err.message, code: err.code, details: err.details }, { status: err.status });
  }
  if (err instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of err.issues) {
      const key = issue.path.join('.') || '_';
      if (!fields[key]) fields[key] = issue.message;
    }
    return NextResponse.json(
      { error: 'Some details need fixing.', code: 'bad_request', details: { fields } },
      { status: 400 },
    );
  }
  logError('Unhandled API error', err);
  return NextResponse.json({ error: 'Something went wrong. Please try again.', code: 'error' }, { status: 500 });
}

/** The raw JSON body. Use when the service validates its own input. */
export async function jsonBody<T = unknown>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw badRequest('The request body must be JSON.');
  }
}

/** The JSON body, validated. Use when the route itself needs the values. */
export async function readJson<T>(req: Request, schema: ZodType<T>): Promise<T> {
  return schema.parse(await jsonBody(req));
}

export const ok = <T>(data: T, init?: ResponseInit) => NextResponse.json(data, init);
