import '@testing-library/jest-dom/vitest';

// Defaults so modules that read config at import time work in tests.
process.env.SESSION_SECRET ??= 'test-session-secret-that-is-at-least-32-characters';
process.env.ALLOWED_EMAIL_DOMAIN ??= 'kidoschools.in';
process.env.APP_URL ??= 'http://localhost:3000';
process.env.STORAGE_DRIVER ??= 'local';
process.env.LOCAL_UPLOAD_DIR ??= './uploads-test';
// Placeholder; database tests replace it with the in-memory server's URI.
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:1/placeholder';
// Never send real email from tests.
process.env.SMTP_HOST = '';
process.env.GEMINI_API_KEY = '';
process.env.GOOGLE_GENAI_USE_VERTEXAI = '';
// No Zoho Books unless a test sets it up (and stubs fetch).
process.env.ZOHO_REFRESH_TOKEN = '';
process.env.ZOHO_KIDO_ORG_ID = '';
process.env.ZOHO_AMELIO_ORG_ID = '';
