import { canManageMasters } from '@/domain/access';
import { ROLES, type Role } from '@/domain/types';
import { forbidden } from '@/lib/errors';
import { jsonBody } from '@/lib/http';
import { api, query } from '@/server/api';
import { listPeople, peopleWithRole, savePerson, type PersonInput } from '@/server/users';

export const dynamic = 'force-dynamic';

/** Admins see everyone; ?role=approver_l1 lists active people with a role (for pickers). */
export const GET = api(async ({ req, actor }) => {
  const role = query(req).role as Role | undefined;
  if (role && (ROLES as readonly string[]).includes(role)) {
    return (await peopleWithRole(role)).map((p) => ({ id: String(p._id), name: p.name, email: p.email }));
  }
  if (!canManageMasters(actor)) throw forbidden();
  return listPeople();
});

export const POST = api(async ({ req, actor }) => savePerson(actor, await jsonBody<PersonInput>(req)));
