// Runs the app on port 3100 against the sandbox database started by `npm run sandbox`.
// Environment variables set here win over .env.local, so the real database is never used.
import { spawn } from 'node:child_process';

const env = {
  ...process.env,
  MONGODB_URI: 'mongodb://127.0.0.1:27099/',
  MONGODB_DB: 'kido-sandbox',
  APP_URL: 'http://localhost:3100',
  STORAGE_DRIVER: 'local',
  LOCAL_UPLOAD_DIR: './uploads-sandbox',
  SMTP_HOST: '',
};

const child = spawn(process.execPath, ['scripts/next.mjs', 'dev', '--webpack', '-p', '3100'], { stdio: 'inherit', env });
child.on('exit', (code) => process.exit(code ?? 0));
