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

    it('makes bootstrap emails admins on first sign-in', async () => {
      const r = await signInWithGoogle({ email: 'boss@kidoschools.in', emailVerified: true, name: 'Boss' });
      expect(r.outcome).toBe('ok');
      const u = await User.findOne({ email: 'boss@kidoschools.in' }).lean();
      expect(u?.roles).toEqual(expect.arrayContaining(['admin', 'finance', 'requester']));
      expect(u?.status).toBe('active');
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
