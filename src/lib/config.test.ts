import { config, isExtractionConfigured, isGoogleSignInConfigured, list } from './config';

describe('config', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('reads defaults', () => {
    process.env.MONGODB_URI = 'mongodb://localhost/x';
    const c = config();
    expect(c.ALLOWED_EMAIL_DOMAIN).toBe('kidoschools.in');
    expect(c.STORAGE_DRIVER).toBe('local');
    expect(c.MAX_UPLOAD_MB).toBe(10);
  });

  it('explains what is wrong', () => {
    process.env.MONGODB_URI = 'mongodb://localhost/x';
    process.env.SESSION_SECRET = 'short';
    expect(() => config()).toThrow(/SESSION_SECRET/);
  });

  it('detects optional integrations', () => {
    process.env.MONGODB_URI = 'mongodb://localhost/x';
    process.env.GOOGLE_CLIENT_ID = '';
    process.env.GEMINI_API_KEY = '';
    expect(isGoogleSignInConfigured()).toBe(false);
    expect(isExtractionConfigured()).toBe(false);
    process.env.GOOGLE_CLIENT_ID = 'id';
    process.env.GOOGLE_CLIENT_SECRET = 'secret';
    process.env.GEMINI_API_KEY = 'key';
    expect(isGoogleSignInConfigured()).toBe(true);
    expect(isExtractionConfigured()).toBe(true);
  });

  it('splits comma lists', () => {
    expect(list(' a@x.in, ,b@x.in ')).toEqual(['a@x.in', 'b@x.in']);
  });
});
