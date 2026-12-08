import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { forbidden } from '@/lib/errors';
import { ROLE_LABELS, type Role } from '@/domain/types';
import { connectDb } from '@/lib/db';
import { SESSION_COOKIE } from '@/lib/session';
import { CostCentre } from '@/models/Masters';
import { actorFromToken, type Actor } from './context';

export interface PageActor extends Actor {
  roleLine: string;
  firstName: string;
  initials: string;
}

/** For server pages: the signed-in person, or a redirect to sign in. */
export async function pageActor(): Promise<PageActor> {
  await connectDb();
  const store = await cookies();
  const actor = await actorFromToken(store.get(SESSION_COOKIE)?.value);
  if (!actor) redirect('/signin?status=pending');
  let roleLine = actor.roles.map((r) => ROLE_LABELS[r]).join(' · ');
  if (actor.baseCostCentreId) {
    const centre = await CostCentre.findById(actor.baseCostCentreId).select('name').lean();
    if (centre) roleLine = centre.name;
  }
  const parts = actor.name.trim().split(/\s+/);
  return {
    ...actor,
    roleLine,
    firstName: parts[0] ?? actor.name,
    initials: (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : ''),
  };
}

/** Sends people without one of the roles back home. */
export function requirePageRole(actor: Actor, ...roles: Role[]) {
  if (!roles.some((r) => actor.roles.includes(r))) redirect('/');
}

/** Admin-only pages: Finance (who can reach Vendors) goes back there. */
export function requireAdminPage(actor: Actor) {
  if (!actor.roles.includes('admin')) redirect(actor.roles.includes('finance') ? '/admin/vendors' : '/');
}

export { forbidden };

/** Turns Mongo documents into plain JSON for client components. */
export const plain = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
