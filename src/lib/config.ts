import { z } from 'zod';

/**
 * Server configuration, read from environment variables.
 * Locally these come from .env.local (never committed); on Cloud Run from
 * environment variables backed by Secret Manager. See .env.example.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_URL: z.string().url().default('http://localhost:3000'),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  MONGODB_DB: z.string().default('kidopayments'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  SESSION_HOURS: z.coerce.number().positive().default(12),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  ALLOWED_EMAIL_DOMAIN: z.string().default('kidoschools.in'),
  /** Comma-separated emails that become admins the first time they sign in. */
  BOOTSTRAP_ADMIN_EMAILS: z.string().default(''),
  /** For testing only: "true" lets those first admins approve their own bills, so one person can try the whole flow. Leave off in production. */
  ALLOW_FIRST_ADMIN_SELF_APPROVAL: z
    .enum(['true', 'false', ''])
    .default('false')
    .transform((v) => v === 'true'),
  /** Comma-separated extra origins allowed to call the API (CORS). The app's own origin is always allowed. */
  ALLOWED_ORIGINS: z.string().default(''),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash'),
  /** Set to "true" to call Gemini through Vertex AI with the service account (Cloud Run). */
  GOOGLE_GENAI_USE_VERTEXAI: z.string().optional(),
  GOOGLE_CLOUD_PROJECT: z.string().optional(),
  GOOGLE_CLOUD_LOCATION: z.string().default('asia-south1'),
  STORAGE_DRIVER: z.enum(['local', 'gcs']).default('local'),
  LOCAL_UPLOAD_DIR: z.string().default('./uploads'),
  GCS_BUCKET: z.string().optional(),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(10),
  /** Email via SMTP (e.g. smtp-relay.gmail.com). If SMTP_HOST is empty, emails are only logged and kept in the outbox. */
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('Kido Payments <finance.india@kidoschools.in>'),
  /** Paying bank: first four letters of its IFSC (UTIB is Axis), and each company's account number. */
  BANK_IFSC_PREFIX: z.string().default('UTIB'),
  BANK_KIDO_ACCOUNT: z.string().default(''),
  BANK_AMELIO_ACCOUNT: z.string().default(''),
  /** Zoho Books (India data centre). Each company has its own organisation. */
  ZOHO_ACCOUNTS_URL: z.string().url().default('https://accounts.zoho.in'),
  ZOHO_API_BASE: z.string().url().default('https://www.zohoapis.in/books/v3'),
  ZOHO_CLIENT_ID: z.string().optional(),
  ZOHO_CLIENT_SECRET: z.string().optional(),
  ZOHO_REFRESH_TOKEN: z.string().optional(),
  ZOHO_KIDO_ORG_ID: z.string().optional(),
  ZOHO_AMELIO_ORG_ID: z.string().optional(),
  /** Shared with Cloud Scheduler: lets the daily job read UTRs from Zoho Books. Leave empty to turn the job off. */
  JOB_SECRET: z.string().min(32, 'JOB_SECRET must be at least 32 characters').optional().or(z.literal('')),
});

export type AppConfig = z.infer<typeof schema>;

let cached: AppConfig | null = null;

export function config(): AppConfig {
  if (cached && process.env.NODE_ENV !== 'test') return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration. Check your env file. ${problems}`);
  }
  cached = parsed.data;
  return cached;
}

export const list = (value: string) =>
  value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export function isGoogleSignInConfigured(): boolean {
  const c = config();
  return Boolean(c.GOOGLE_CLIENT_ID && c.GOOGLE_CLIENT_SECRET);
}

export function isExtractionConfigured(): boolean {
  const c = config();
  return Boolean(c.GEMINI_API_KEY || (c.GOOGLE_GENAI_USE_VERTEXAI === 'true' && c.GOOGLE_CLOUD_PROJECT));
}
