import type { Role } from '@/domain/types';
import { signSession } from '@/lib/session';
import { CostCategory, CostCentre } from '@/models/Masters';
import { User } from '@/models/User';
import { Vendor } from '@/models/Vendor';
import type { Actor } from '@/server/context';

let n = 0;
const uniq = () => `${Date.now().toString(36)}${(n++).toString(36)}`;

export async function makeCentre(over: Partial<{ code: string; name: string; status: string; type: string; company: string }> = {}) {
  const id = uniq();
  return CostCentre.create({ code: over.code ?? `CC-${id}`, name: over.name ?? `Centre ${id}`, ...over });
}

export async function makeCategory(over: Partial<{ code: string; name: string; status: string; type: string }> = {}) {
  return CostCategory.create({ code: over.code ?? `CAT-${uniq()}`, name: over.name ?? 'Repairs', ...over });
}

export async function makeUser(roles: Role[], over: Record<string, unknown> = {}) {
  const id = uniq();
  return User.create({ email: `u${id}@kidoschools.in`, name: `User ${id}`, status: 'active', roles, ...over });
}

export const actorOf = (u: { _id: unknown; email: string; name: string; roles: unknown; baseCostCentreId?: unknown }): Actor => ({
  id: String(u._id),
  email: u.email,
  name: u.name,
  roles: u.roles as Role[],
  baseCostCentreId: u.baseCostCentreId ? String(u.baseCostCentreId) : null,
});

/** An admin, approvers and a requester wired up with a base centre. */
export async function makeTeam() {
  const centre = await makeCentre();
  const admin = await makeUser(['admin', 'finance']);
  const l1 = await makeUser(['approver_l1']);
  const l2 = await makeUser(['approver_l2']);
  const requester = await makeUser(['requester'], {
    baseCostCentreId: centre._id,
    l1ApproverId: l1._id,
    l2ApproverId: l2._id,
  });
  const category = await makeCategory();
  return { centre, admin, l1, l2, requester, category };
}

export async function makeVendor(over: Record<string, unknown> = {}) {
  return Vendor.create({ legalName: `Vendor ${uniq()}`, status: 'verified', ...over });
}

export async function cookieFor(u: { _id: unknown; email: string; name: string }) {
  return `kp_session=${await signSession({ sub: String(u._id), email: u.email, name: u.name })}`;
}
