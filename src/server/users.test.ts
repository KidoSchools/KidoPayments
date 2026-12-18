import { ROLES } from '@/domain/types';
import { User } from '@/models/User';
import { AuditLog } from '@/models/Support';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeCentre, makeUser } from '../../tests/factories';
import { isAllowedDomain, savePerson, signInWithGoogle } from './users';
import { actorFromToken } from './context';
import { signSession } from '@/lib/session';

describe('users service', () => {
  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(async () => {
    await resetTestDb();
    process.env.BOOTSTRAP_ADMIN_EMAILS = 'boss@kidoschools.in';
    process.env.ALLOW_FIRST_ADMIN_SELF_APPROVAL = 'false';
  });

  describe('first admin approving their own bills', () => {
    const signInBoss = () => signInWithGoogle({ email: 'boss@kidoschools.in', emailVerified: true, name: 'Boss' });

    it('stays off by default: no self approvers, and the actor can’t approve their own bills', async () => {
      await signInBoss();
      const u = (await User.findOne({ email: 'boss@kidoschools.in' }).lean())!;
      expect([u.l1ApproverId ?? null, u.l2ApproverId ?? null]).toEqual([null, null]);
      const actor = await actorFromToken(await signSession({ sub: String(u._id), email: u.email, name: u.name }));
      expect(actor?.selfApproval).toBeUndefined();
    });

    it('when switched on, makes the first admin their own approver and lets them approve their own bills', async () => {
      process.env.ALLOW_FIRST_ADMIN_SELF_APPROVAL = 'true';
      await signInBoss();
      const u = (await User.findOne({ email: 'boss@kidoschools.in' }).lean())!;
      expect([String(u.l1ApproverId), String(u.l2ApproverId)]).toEqual([String(u._id), String(u._id)]);
      const actor = await actorFromToken(await signSession({ sub: String(u._id), email: u.email, name: u.name }));
      expect(actor?.selfApproval).toBe(true);
      // Saving them in People with themselves as approvers is allowed.
      const centre = await makeCentre();
      const saved = await savePerson(actor!, { email: u.email, name: u.name, roles: [...ROLES], baseCostCentreId: String(centre._id), l1ApproverId: String(u._id), l2ApproverId: String(u._id) }, String(u._id));
      expect(saved.status).toBe('active');
    });

    it('never applies to anyone other than the first admins', async () => {
      process.env.ALLOW_FIRST_ADMIN_SELF_APPROVAL = 'true';
      const admin = actorOf(await makeUser(['admin']));
      const centre = await makeCentre();
      const other = await makeUser(['requester', 'approver_l1', 'approver_l2'], { email: 'other@kidoschools.in' });
      await expect(
        savePerson(admin, { email: 'other@kidoschools.in', name: 'O', roles: ['requester', 'approver_l1', 'approver_l2'], baseCostCentreId: String(centre._id), l1ApproverId: String(other._id), l2ApproverId: String(other._id) }, String(other._id)),
      ).rejects.toThrow(/can’t approve their own/);
      const actor = await actorFromToken(await signSession({ sub: String(other._id), email: other.email, name: other.name }));
      expect(actor?.selfApproval).toBeUndefined();
    });
  });

  describe('signInWithGoogle', () => {
    it('refuses other domains and unverified emails', async () => {
      expect(await signInWithGoogle({ email: 'x@gmail.com', emailVerified: true, name: 'X' })).toEqual({ outcome: 'wrong_domain' });
      expect(await signInWithGoogle({ email: 'x@kidoschools.in', emailVerified: false, name: 'X' })).toEqual({ outcome: 'wrong_domain' });
      expect(await signInWithGoogle({ email: 'x@evilkidoschools.in', emailVerified: true, name: 'X' })).toEqual({ outcome: 'wrong_domain' });
      expect(await User.countDocuments()).toBe(0);
    });

    it('records unknown Kido people as waiting for a role', async () => {
      const r = await signInWithGoogle({ email: 'New.Person@KidoSchools.in', emailVerified: true, name: 'New Person' });
      expect(r).toEqual({ outcome: 'pending' });
      const u = await User.findOne({ email: 'new.person@kidoschools.in' });
      expect(u?.status).toBe('pending');
      expect(await AuditLog.countDocuments({ action: 'requested_access' })).toBe(1);
      // signing in again stays pending, no duplicate
      expect((await signInWithGoogle({ email: 'new.person@kidoschools.in', emailVerified: true, name: 'N' })).outcome).toBe('pending');
      expect(await User.countDocuments()).toBe(1);
    });

    it('gives bootstrap emails every role on first sign-in', async () => {
      const r = await signInWithGoogle({ email: 'boss@kidoschools.in', emailVerified: true, name: 'Boss' });
      expect(r.outcome).toBe('ok');
      const u = await User.findOne({ email: 'boss@kidoschools.in' }).lean();
      expect([...(u?.roles ?? [])].sort()).toEqual([...ROLES].sort());
      expect(u?.status).toBe('active');
    });

    it('starts first admins at Kido Corporate, once that centre exists', async () => {
      await signInWithGoogle({ email: 'boss@kidoschools.in', emailVerified: true, name: 'Boss' });
      expect((await User.findOne({ email: 'boss@kidoschools.in' }).lean())?.baseCostCentreId ?? null).toBeNull();
      const corporate = await makeCentre({ name: 'Kido Corporate', type: 'head_office', company: 'kido' });
      await signInWithGoogle({ email: 'boss@kidoschools.in', emailVerified: true, name: 'Boss' });
      expect(String((await User.findOne({ email: 'boss@kidoschools.in' }).lean())?.baseCostCentreId)).toBe(String(corporate._id));
      // Someone else signing in does not get it.
      await makeUser(['requester'], { email: 'a@kidoschools.in', baseCostCentreId: null });
      await signInWithGoogle({ email: 'a@kidoschools.in', emailVerified: true, name: 'A' });
      expect((await User.findOne({ email: 'a@kidoschools.in' }).lean())?.baseCostCentreId ?? null).toBeNull();
    });

    it('lets active users in and refuses disabled ones', async () => {
      await makeUser(['requester'], { email: 'a@kidoschools.in' });
      await makeUser(['requester'], { email: 'd@kidoschools.in', status: 'disabled' });
      expect((await signInWithGoogle({ email: 'a@kidoschools.in', emailVerified: true, name: 'A' })).outcome).toBe('ok');
      expect((await signInWithGoogle({ email: 'd@kidoschools.in', emailVerified: true, name: 'D' })).outcome).toBe('pending');
    });
  });

  it('only accepts the exact domain', () => {
    expect(isAllowedDomain('a@kidoschools.in')).toBe(true);
    expect(isAllowedDomain('a@kidoschools.in.evil.com')).toBe(false);
  });

  describe('actorFromToken', () => {
    it('returns null for disabled users even with a valid token', async () => {
      const u = await makeUser(['requester'], { status: 'disabled' });
      const token = await signSession({ sub: String(u._id), email: u.email, name: u.name });
      expect(await actorFromToken(token)).toBeNull();
    });
    it('reads roles fresh from the database', async () => {
      const u = await makeUser(['requester']);
      const token = await signSession({ sub: String(u._id), email: u.email, name: u.name });
      await User.updateOne({ _id: u._id }, { roles: ['finance'] });
      expect((await actorFromToken(token))?.roles).toEqual(['finance']);
    });
  });

  describe('savePerson', () => {
    it('requires a centre and both approvers for requesters', async () => {
      const admin = actorOf(await makeUser(['admin']));
      await expect(savePerson(admin, { email: 'r@kidoschools.in', name: 'R', roles: ['requester'] })).rejects.toThrow();
    });

    it('adds a requester with valid approvers', async () => {
      const admin = actorOf(await makeUser(['admin']));
      const centre = await makeCentre();
      const l1 = await makeUser(['approver_l1']);
      const l2 = await makeUser(['approver_l2']);
      const saved = await savePerson(admin, {
        email: 'R@kidoschools.in',
        name: 'Ravi',
        roles: ['requester'],
        baseCostCentreId: String(centre._id),
        l1ApproverId: String(l1._id),
        l2ApproverId: String(l2._id),
      });
      expect(saved.email).toBe('r@kidoschools.in');
      expect(saved.status).toBe('active');
    });

    it('refuses approvers without the right role', async () => {
      const admin = actorOf(await makeUser(['admin']));
      const centre = await makeCentre();
      const notApprover = await makeUser(['requester']);
      await expect(
        savePerson(admin, {
          email: 'r2@kidoschools.in',
          name: 'R2',
          roles: ['requester'],
          baseCostCentreId: String(centre._id),
          l1ApproverId: String(notApprover._id),
          l2ApproverId: String(notApprover._id),
        }),
      ).rejects.toThrow(/Level 1 approver/);
    });

    it('refuses other domains', async () => {
      const admin = actorOf(await makeUser(['admin']));
      await expect(savePerson(admin, { email: 'x@gmail.com', name: 'X', roles: ['finance'] })).rejects.toThrow(/kidoschools/);
    });

    it('gives access to someone waiting', async () => {
      const admin = actorOf(await makeUser(['admin']));
      await signInWithGoogle({ email: 'wait@kidoschools.in', emailVerified: true, name: 'Wait' });
      await savePerson(admin, { email: 'wait@kidoschools.in', name: 'Wait', roles: ['finance'] });
      expect((await User.findOne({ email: 'wait@kidoschools.in' }))?.status).toBe('active');
      expect(await AuditLog.countDocuments({ action: 'granted_access' })).toBe(1);
    });

    it('refuses duplicates and keeps at least one admin', async () => {
      const adminUser = await makeUser(['admin']);
      const admin = actorOf(adminUser);
      await expect(savePerson(admin, { email: adminUser.email, name: 'Dup', roles: ['finance'] })).rejects.toThrow(/already/);
      await expect(
        savePerson(admin, { email: adminUser.email, name: adminUser.name, roles: ['finance'] }, String(adminUser._id)),
      ).rejects.toThrow(/at least one active admin/);
    });
  });
});
