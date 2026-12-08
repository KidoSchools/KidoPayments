import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import { signSession } from '@/lib/session';

const make = (url: string, init: { method?: string; origin?: string; cookie?: string } = {}) => {
  const headers: Record<string, string> = {};
  if (init.origin) headers.origin = init.origin;
  if (init.cookie) headers.cookie = init.cookie;
  return new NextRequest(url, { method: init.method ?? 'GET', headers });
};

describe('proxy (CORS and sign-in gate)', () => {
  beforeEach(() => {
    process.env.APP_URL = 'http://localhost:3000';
    process.env.ALLOWED_ORIGINS = 'https://payments.kidoschools.in';
  });

  it('answers preflight from allowed origins', async () => {
    const res = await proxy(make('http://localhost:3000/api/bills', { method: 'OPTIONS', origin: 'https://payments.kidoschools.in' }));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://payments.kidoschools.in');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('refuses other origins', async () => {
    expect((await proxy(make('http://localhost:3000/api/bills', { method: 'OPTIONS', origin: 'https://evil.example' }))).status).toBe(403);
    expect((await proxy(make('http://localhost:3000/api/bills', { method: 'POST', origin: 'https://evil.example' }))).status).toBe(403);
  });

  it('lets same-origin and origin-less API calls through', async () => {
    const res = await proxy(make('http://localhost:3000/api/bills', { method: 'POST', origin: 'http://localhost:3000' }));
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');
    expect((await proxy(make('http://localhost:3000/api/health'))).headers.get('x-middleware-next')).toBe('1');
  });

  it('sends signed-out visitors to sign in, and lets signed-in ones through', async () => {
    const out = await proxy(make('http://localhost:3000/bills'));
    expect(out.status).toBe(307);
    expect(out.headers.get('location')).toBe('http://localhost:3000/signin');
    expect((await proxy(make('http://localhost:3000/signin'))).headers.get('x-middleware-next')).toBe('1');
    const token = await signSession({ sub: '65a1b2c3d4e5f60718293a4b', email: 'a@kidoschools.in', name: 'A' });
    expect((await proxy(make('http://localhost:3000/bills', { cookie: `kp_session=${token}` }))).headers.get('x-middleware-next')).toBe('1');
  });
});
