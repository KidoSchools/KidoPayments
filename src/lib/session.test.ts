import { SignJWT } from 'jose';
import { sessionCookieOptions, signSession, verifySession } from './session';

describe('session tokens', () => {
  const claims = { sub: '65a1b2c3d4e5f60718293a4b', email: 'asha@kidoschools.in', name: 'Asha Rao' };

  it('round-trips claims', async () => {
    const token = await signSession(claims);
    expect(await verifySession(token)).toEqual(claims);
  });

  it('rejects missing, garbage and tampered tokens', async () => {
    expect(await verifySession(undefined)).toBeNull();
    expect(await verifySession('not-a-token')).toBeNull();
    const token = await signSession(claims);
    const [h, p, s] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'x', email: 'evil@kidoschools.in', iss: 'kido-payments' })).toString(
      'base64url',
    );
    expect(await verifySession(`${h}.${forged}.${s}`)).toBeNull();
    expect(p).toBeTruthy();
  });

  it('rejects tokens signed with another secret', async () => {
    const other = await new SignJWT({ email: claims.email })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.sub)
      .setIssuer('kido-payments')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('a-completely-different-secret-of-enough-length'));
    expect(await verifySession(other)).toBeNull();
  });

  it('rejects expired tokens', async () => {
    const token = await signSession(claims, -1);
    expect(await verifySession(token)).toBeNull();
  });

  it('uses httpOnly lax cookies, secure only on https', () => {
    const opts = sessionCookieOptions();
    expect(opts.httpOnly).toBe(true);
    expect(opts.sameSite).toBe('lax');
    expect(opts.secure).toBe(false);
  });
});
