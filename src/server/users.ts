import { z } from 'zod';
import { ROLES, type Role } from '@/domain/types';
import { config } from '@/lib/config';
import { canManageMasters } from '@/domain/access';
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors';
import { isValidId, toId } from '@/models/common';
import { centreKey, CostCentre } from '@/models/Masters';
import { User, type UserStatus } from '@/models/User';
import { audit } from './audit';
import { isBootstrapEmail, mayApproveOwnBills, type Actor } from './context';

export interface GoogleProfile {
  email: string;
  emailVerified: boolean;
  name: string;
  picture?: string;
}

export type SignInResult =
  | { outcome: 'ok'; user: { id: string; email: string; name: string } }
  | { outcome: 'pending' }
  | { outcome: 'wrong_domain' };

/** The first admins get every role, so one person can set up and try each part of the app. */
const BOOTSTRAP_ROLES: Role[] = [...ROLES];
/** The base cost centre first admins start with. */
const BOOTSTRAP_CENTRE = 'Kido Corporate';

export function isAllowedDomain(email: string, domain = config().ALLOWED_EMAIL_DOMAIN): boolean {
  return email.toLowerCase().endsWith(`@${domain.toLowerCase()}`);
}

/**
 * Decides what happens when someone signs in with Google:
 * - Only verified @kidoschools.in accounts get in.
 * - Bootstrap admins (from config) are created / activated with every role.
 * - Anyone else unknown is recorded as waiting for a role, so an admin can set them up.
 */
export async function signInWithGoogle(profile: GoogleProfile): Promise<SignInResult> {
  const email = profile.email.trim().toLowerCase();
  if (!profile.emailVerified || !isAllowedDomain(email)) return { outcome: 'wrong_domain' };

  const isBootstrap = isBootstrapEmail(email);
  let user = await User.findOne({ email });

  if (!user) {
    user = await User.create({
      email,
      name: profile.name || email.split('@')[0],
      picture: profile.picture,
      status: isBootstrap ? 'active' : 'pending',
      roles: isBootstrap ? BOOTSTRAP_ROLES : [],
    });
    // On a test setup, a first admin is their own approver at both levels, so they can try the whole flow.
    if (isBootstrap && mayApproveOwnBills(email)) {
      user.l1ApproverId = user._id;
      user.l2ApproverId = user._id;
      await user.save();
    }
    await audit(
      null,
      'user',
      String(user._id),
      isBootstrap ? 'bootstrap_admin' : 'requested_access',
      isBootstrap ? `${user.name} signed in as the first admin` : `${user.name} asked for access`,
    );
  } else if (isBootstrap && user.status !== 'active') {
    user.status = 'active';
    user.roles = [...new Set([...(user.roles as Role[]), ...BOOTSTRAP_ROLES])];
  }
  // A first admin without a base cost centre starts at Kido Corporate, once it exists.
  if (isBootstrap && !user.baseCostCentreId) {
    const corporate = await CostCentre.findOne({ nameKey: centreKey(BOOTSTRAP_CENTRE), status: 'active' }).select('_id').lean();
    if (corporate) user.baseCostCentreId = corporate._id;
  }

  if (user.status !== 'active') {
    await user.save();
    return { outcome: 'pending' };
  }
  user.lastSignInAt = new Date();
  if (profile.picture) user.picture = profile.picture;
  if (!user.name && profile.name) user.name = profile.name;
  await user.save();
  return { outcome: 'ok', user: { id: String(user._id), email: user.email, name: user.name } };
}

const objectId = z.string().refine(isValidId, 'Pick one from the list.');
const optionalId = z
  .union([objectId, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

export const personInput = z
  .object({
    email: z.string().trim().toLowerCase().email('Enter a valid email.'),
    name: z.string().trim().min(1, 'Enter a name.'),
    baseCostCentreId: optionalId,
    roles: z.array(z.enum(ROLES)).min(1, 'Pick at least one role.'),
    l1ApproverId: optionalId,
    l2ApproverId: optionalId,
    status: z.enum(['active', 'disabled']).default('active'),
  })
  .superRefine((p, ctx) => {
    if (p.roles.includes('requester')) {
      if (!p.baseCostCentreId) ctx.addIssue({ code: 'custom', path: ['baseCostCentreId'], message: 'Pick a base cost centre.' });
      if (!p.l1ApproverId) ctx.addIssue({ code: 'custom', path: ['l1ApproverId'], message: 'Pick a Level 1 approver.' });
      if (!p.l2ApproverId) ctx.addIssue({ code: 'custom', path: ['l2ApproverId'], message: 'Pick a Level 2 approver.' });
    }
  });
export type PersonInput = z.input<typeof personInput>;

async function checkPersonRefs(p: z.infer<typeof personInput>, selfId?: string) {
  if (!isAllowedDomain(p.email)) throw badRequest(`Use a @${config().ALLOWED_EMAIL_DOMAIN} Google account.`);
  if (p.baseCostCentreId && !(await CostCentre.exists({ _id: p.baseCostCentreId, status: 'active' })))
    throw badRequest('That cost centre isn’t active.');
  for (const [field, role] of [
    ['l1ApproverId', 'approver_l1'],
    ['l2ApproverId', 'approver_l2'],
  ] as const) {
    const id = p[field];
    if (!id) continue;
    if (id === selfId && !mayApproveOwnBills(p.email)) throw badRequest('Someone can’t approve their own bills.');
    const approver = await User.findOne({ _id: id, status: 'active', roles: role }).lean();
    if (!approver) throw badRequest(`The ${role === 'approver_l1' ? 'Level 1' : 'Level 2'} approver must be an active ${role === 'approver_l1' ? 'Approver L1' : 'Approver L2'}.`);
  }
}

async function ensureAnotherAdmin(userId: string) {
  const others = await User.countDocuments({ _id: { $ne: toId(userId) }, roles: 'admin', status: 'active' });
  if (others === 0) throw conflict('Kido Payments needs at least one active admin.');
}

/** Admin adds a person, or sets up someone who is waiting for a role. */
export async function savePerson(actor: Actor, input: PersonInput, id?: string) {
  if (!canManageMasters(actor)) throw forbidden();
  const p = personInput.parse(input);
  await checkPersonRefs(p, id);
  let user = id ? await User.findById(id) : await User.findOne({ email: p.email });
  if (id && !user) throw notFound('Person not found.');
  if (!id && user && user.status !== 'pending') throw conflict('Someone with that email is already set up.');

  if (user && (user.roles as Role[]).includes('admin') && (!p.roles.includes('admin') || p.status !== 'active')) {
    await ensureAnotherAdmin(String(user._id));
  }
  const wasPending = user?.status === 'pending';
  const fields = {
    email: p.email,
    name: p.name,
    baseCostCentreId: p.baseCostCentreId ? toId(p.baseCostCentreId) : undefined,
    roles: p.roles,
    l1ApproverId: p.l1ApproverId ? toId(p.l1ApproverId) : undefined,
    l2ApproverId: p.l2ApproverId ? toId(p.l2ApproverId) : undefined,
    status: p.status as UserStatus,
  };
  if (user) {
    user.set(fields);
    await user.save();
  } else {
    user = await User.create(fields);
  }
  await audit(
    actor,
    'user',
    String(user._id),
    id ? 'updated' : wasPending ? 'granted_access' : 'added',
    `${id ? 'Updated' : wasPending ? 'Gave access to' : 'Added'} ${p.name} (${p.roles.join(', ')})`,
    { roles: p.roles, status: p.status },
  );
  return user.toObject();
}

export async function listPeople() {
  return User.find().sort({ status: 1, name: 1 }).lean();
}

export async function countPending() {
  return User.countDocuments({ status: 'pending' });
}

/** Active people with a given role, for approver pickers. */
export async function peopleWithRole(role: Role) {
  return User.find({ status: 'active', roles: role }).sort({ name: 1 }).select('name email').lean();
}
