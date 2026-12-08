import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { buildAuthUrl, exchangeCode, newOAuthState } from './google';

describe('google sign-in', () => {
  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = 'client-123';
    process.env.GOOGLE_CLIENT_SECRET = 'secret';
  });

  it('builds an auth URL with PKCE, state and the Kido domain hint', () => {
    const { state, challenge, verifier } = newOAuthState();
    expect(verifier.length).toBeGreaterThan(43);
    const url = new URL(buildAuthUrl(state, challenge));
    expect(url.searchParams.get('client_id')).toBe('client-123');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/auth/callback/google');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe(state);
    expect(url.searchParams.get('hd')).toBe('kidoschools.in');
  });

  async function setup(claims: Record<string, unknown>, aud = 'client-123') {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
    const keys = createLocalJWKSet({ keys: [jwk] });
    const idToken = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer('https://accounts.google.com')
      .setAudience(aud)
      .setExpirationTime('5m')
      .sign(privateKey);
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ id_token: idToken }), { status: 200 }));
    return { keys, fetchFn: fetchFn as unknown as typeof fetch, rawFetch: fetchFn };
  }

  it('returns the verified profile', async () => {
    const { keys, fetchFn, rawFetch } = await setup({ email: 'a@kidoschools.in', email_verified: true, name: 'Asha' });
    const profile = await exchangeCode('code', 'verifier', { fetchFn, keys });
    expect(profile).toEqual({ email: 'a@kidoschools.in', emailVerified: true, name: 'Asha', picture: undefined });
    const body = String((rawFetch.mock.calls[0] as unknown[])[1] && ((rawFetch.mock.calls[0] as unknown[])[1] as RequestInit).body);
    expect(body).toContain('code_verifier=verifier');
  });

  it('rejects tokens for another client', async () => {
    const { keys, fetchFn } = await setup({ email: 'a@kidoschools.in', email_verified: true }, 'other-client');
    await expect(exchangeCode('code', 'v', { fetchFn, keys })).rejects.toThrow();
  });

  it('fails when Google refuses the code', async () => {
    const fetchFn = (async () => new Response('bad', { status: 400 })) as unknown as typeof fetch;
    await expect(exchangeCode('code', 'v', { fetchFn })).rejects.toThrow(/400/);
  });
});
