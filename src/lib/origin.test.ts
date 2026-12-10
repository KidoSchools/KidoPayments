import { afterEach, describe, expect, it } from 'vitest';
import { publicOrigin } from './origin';

const headers = (h: Record<string, string>) => ({ headers: new Headers(h) });

describe('publicOrigin', () => {
  afterEach(() => {
    process.env.APP_URL = 'http://localhost:3000';
    process.env.ALLOWED_ORIGINS = '';
  });

  it('uses APP_URL when the address is APP_URL or unknown', () => {
    expect(publicOrigin(headers({ host: 'localhost:3000' }))).toBe('http://localhost:3000');
    expect(publicOrigin(headers({ host: 'evil.example' }))).toBe('http://localhost:3000');
    expect(publicOrigin(headers({}))).toBe('http://localhost:3000');
  });

  it('uses an address from ALLOWED_ORIGINS, e.g. the laptop’s IP for phones', () => {
    process.env.ALLOWED_ORIGINS = 'http://192.168.0.139:3000, https://kp.example.dev';
    expect(publicOrigin(headers({ host: '192.168.0.139:3000' }))).toBe('http://192.168.0.139:3000');
    expect(publicOrigin(headers({ host: 'kp.example.dev', 'x-forwarded-proto': 'https' }))).toBe('https://kp.example.dev');
    // Right host, wrong scheme: not on the list.
    expect(publicOrigin(headers({ host: 'kp.example.dev', 'x-forwarded-proto': 'http' }))).toBe('http://localhost:3000');
  });

  it('prefers the forwarded host behind a proxy (Cloud Run, tunnels)', () => {
    process.env.APP_URL = 'https://payments.kidoschools.in';
    expect(publicOrigin(headers({ host: 'internal:8080', 'x-forwarded-host': 'payments.kidoschools.in', 'x-forwarded-proto': 'https' }))).toBe('https://payments.kidoschools.in');
  });
});
