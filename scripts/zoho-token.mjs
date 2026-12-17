// Exchanges a one-time Zoho Self Client code for a refresh token and saves it in .env.local.
// Usage: npm run zoho:token -- <code>
// The token is written to the file only; it is never printed.
import { readFileSync, writeFileSync } from 'node:fs';

const ENV_FILE = '.env.local';
const code = (process.argv[2] ?? '').trim();
const { ZOHO_ACCOUNTS_URL, ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET } = process.env;

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

if (!code) fail('Paste the code from the Zoho API console after the command: npm run zoho:token -- <code>');
if (!ZOHO_ACCOUNTS_URL || !ZOHO_CLIENT_ID || !ZOHO_CLIENT_SECRET) {
  fail(`Fill in ZOHO_ACCOUNTS_URL, ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET in ${ENV_FILE} first.`);
}

const params = new URLSearchParams({
  grant_type: 'authorization_code',
  client_id: ZOHO_CLIENT_ID,
  client_secret: ZOHO_CLIENT_SECRET,
  code,
});
const res = await fetch(`${ZOHO_ACCOUNTS_URL}/oauth/v2/token?${params}`, { method: 'POST' });
const body = await res.json().catch(() => ({}));

if (!res.ok || body.error || !body.refresh_token) {
  const why = {
    invalid_code: 'The code has expired or was already used. Generate a new one and run this again within a few minutes.',
    invalid_client: 'Zoho doesn’t recognise the client ID. Check ZOHO_CLIENT_ID, and that ZOHO_ACCOUNTS_URL is the India one (accounts.zoho.in).',
    invalid_client_secret: 'The client secret is wrong. Copy it again from the Self Client’s Client Secret tab.',
  }[body.error];
  fail(`Zoho refused the code: ${why ?? body.error ?? `HTTP ${res.status}`}`);
}

const env = readFileSync(ENV_FILE, 'utf8');
const line = `ZOHO_REFRESH_TOKEN=${body.refresh_token}`;
const next = /^ZOHO_REFRESH_TOKEN=.*$/m.test(env)
  ? env.replace(/^ZOHO_REFRESH_TOKEN=.*$/m, line)
  : `${env.replace(/\n?$/, '\n')}${line}\n`;
writeFileSync(ENV_FILE, next);

console.info(`\nDone. The refresh token is saved in ${ENV_FILE}.`);
if (body.api_domain) console.info(`Zoho API domain: ${body.api_domain}`);
if (body.scope) console.info(`Access granted: ${String(body.scope).split(/[ ,]+/).join(', ')}`);
console.info('Restart the dev server so it picks up the token.\n');
