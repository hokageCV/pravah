import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { sign } from 'hono/jwt';

const RESET_PASSWORD = 'Test@123';
const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

const email = process.argv[2];
const baseUrl = process.argv[3] ?? 'http://localhost:8787';

if (!email) {
  console.error('Usage: pnpm reset-password <email> [baseUrl]');
  process.exit(1);
}

function readEnv(file) {
  const env = {};
  for (const line of readFileSync(join(BACKEND_DIR, file), 'utf8').split(
    '\n',
  )) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    env[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return env;
}

function readWranglerDevVar(name) {
  const toml = readFileSync(join(BACKEND_DIR, 'wrangler.toml'), 'utf8');
  const devBlock =
    toml.match(/\[env\.dev\.vars\]\n([\s\S]*?)(?=\n\[|\s*$)/)?.[1] ?? '';
  return devBlock.match(new RegExp(`^\\s*${name}\\s*=\\s*'([^']*)'`, 'm'))?.[1];
}

const env = readEnv('.env');
const jwtSecret = readWranglerDevVar('JWT_SECRET');
const devDatabaseUrl = readWranglerDevVar('DATABASE_URL');

if (!env.DATABASE_URL || !env.DATABASE_AUTH_TOKEN || !jwtSecret) {
  console.error(
    'Missing DATABASE_URL/DATABASE_AUTH_TOKEN in .env or JWT_SECRET in wrangler.toml [env.dev.vars]',
  );
  process.exit(1);
}

if (env.APP_ENV !== 'development' || env.DATABASE_URL !== devDatabaseUrl) {
  console.error(
    'Refusing to run: this script is restricted to the dev database.\n' +
      'Expected APP_ENV=development and DATABASE_URL to match wrangler.toml [env.dev.vars].',
  );
  process.exit(1);
}

const db = createClient({
  url: env.DATABASE_URL,
  authToken: env.DATABASE_AUTH_TOKEN,
});

const { rows } = await db.execute({
  sql: 'SELECT id FROM users WHERE email = ?',
  args: [email],
});

if (rows.length === 0) {
  console.error(`No user found with email: ${email}`);
  process.exit(1);
}

const token = await sign(
  {
    userId: rows[0].id,
    purpose: 'password-reset',
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
  },
  jwtSecret,
);

let res;
try {
  res = await fetch(`${baseUrl}/auth/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password: RESET_PASSWORD }),
  });
} catch (error) {
  const cause = error.cause?.code ?? error.cause ?? 'unknown reason';
  console.error(
    `Dev server unreachable at ${baseUrl} (${cause}).\n` +
      'Start it with `pnpm dev` in backend/ first. ' +
      'If it runs on a different port, pass it: pnpm reset-password <email> <baseUrl>',
  );
  process.exit(1);
}

const body = await res.json();

if (!res.ok) {
  console.error(`Reset failed (${res.status}):`, body);
  process.exit(1);
}

console.log(`Password for ${email} reset to '${RESET_PASSWORD}'.`);
