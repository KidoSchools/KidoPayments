import type { NextRequest } from 'next/server';
import type { Viewer } from '@/domain/access';
import type { Role } from '@/domain/types';
import { connectDb } from '@/lib/db';
import { forbidden, unauthorized } from '@/lib/errors';
import { SESSION_COOKIE, verifySession } from '@/lib/session';
import { User } from '@/models/User';

/** The signed-in person making a request. Roles come fresh from the database. */
export interface Actor extends Viewer {
  email: string;
  name: string;
  baseCostCentreId: string | null;
}

export async function actorFromToken(token: string | undefined | null): Promise<Actor | null> {
  const claims = await verifySession(token);
  if (!claims) return null;
  await connectDb();
  const user = await User.findById(claims.sub).lean();
  if (!user || user.status !== 'active') return null;
  return {
    id: String(user._id),
    email: user.email,
    name: user.name,
    roles: (user.roles ?? []) as Role[],
    baseCostCentreId: user.baseCostCentreId ? String(user.baseCostCentreId) : null,
  };
}

/** For API routes: the signed-in, active user, or a 401. */
export async function requireActor(req: NextRequest | Request): Promise<Actor> {
  const token =
    'cookies' in req && typeof (req as NextRequest).cookies?.get === 'function'
      ? (req as NextRequest).cookies.get(SESSION_COOKIE)?.value
      : readCookie(req.headers.get('cookie'), SESSION_COOKIE);
  const actor = await actorFromToken(token);
  if (!actor) throw unauthorized();
  return actor;
}

export function requireRole(actor: Actor, ...roles: Role[]): void {
  if (!roles.some((r) => actor.roles.includes(r))) throw forbidden();
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}
