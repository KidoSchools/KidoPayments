import { allowedOrigins, corsHeaders } from './cors';

describe('cors', () => {
  it('always allows the app origin and adds valid extras', () => {
    expect(allowedOrigins('http://localhost:3000/', ' https://payments.kidoschools.in/ , bad url,')).toEqual([
      'http://localhost:3000',
      'https://payments.kidoschools.in',
    ]);
  });

  it('echoes an allowed origin with credentials, never *', () => {
    const h = corsHeaders('http://localhost:3000', ['http://localhost:3000']);
    expect(h?.['Access-Control-Allow-Origin']).toBe('http://localhost:3000');
    expect(h?.['Access-Control-Allow-Credentials']).toBe('true');
    expect(h?.Vary).toBe('Origin');
  });

  it('refuses unknown or missing origins', () => {
    expect(corsHeaders('https://evil.example', ['http://localhost:3000'])).toBeNull();
    expect(corsHeaders(null, ['http://localhost:3000'])).toBeNull();
  });
});
