import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

const { createClient } = createRequire(
  resolve(import.meta.dirname, '../../backend/package.json'),
)('@libsql/client');

const frontend = resolve(import.meta.dirname, '..');
const backend = resolve(frontend, '../backend');
const databasePort = 8080;
const databaseUrl = `http://127.0.0.1:${databasePort}`;
const container = `pravah-e2e-${randomUUID()}`;
const volume = `${container}-data`;
const image =
  'ghcr.io/tursodatabase/libsql-server@sha256:6dd3eb276d9d3604e4a48ac4a999a2e267814732d57d7e94c04ba71482333a67';
const args = process.argv.slice(2);
const testArgs = [];
let slowMo;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--slow-mo' || arg.startsWith('--slow-mo=')) {
    const value = arg === '--slow-mo' ? args[++i] : arg.slice(10);
    if (!/^\d+$/.test(value ?? ''))
      throw new Error(
        '--slow-mo requires a non-negative integer in milliseconds',
      );
    slowMo = Number(value);
    if (!Number.isSafeInteger(slowMo))
      throw new Error('--slow-mo is too large');
  } else {
    testArgs.push(arg);
  }
}
const children = new Set();
let volumeCreated = false;
let containerStarted = false;
let stopping = false;

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: 'inherit', ...options });
}

function start(command, args, cwd, env = process.env) {
  // The Worker logs auth headers and SQL parameters in development. Never print them.
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: 'ignore',
    detached: true,
  });
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}

async function checkSchema() {
  const db = createClient({
    url: databaseUrl,
    authToken: 'local-e2e-token',
  });
  try {
    const columns = {
      users: [
        'id',
        'username',
        'email',
        'password',
        'email_verified',
        'created_at',
        'updated_at',
        'role',
        'coach_access',
        'coach_requested_at',
      ],
      habits: [
        'id',
        'user_id',
        'name',
        'is_active',
        'description',
        'created_at',
        'updated_at',
      ],
      goals: [
        'id',
        'habit_id',
        'level',
        'target_value',
        'unit',
        'description',
        'created_at',
        'updated_at',
      ],
      habit_logs: [
        'id',
        'habit_id',
        'date',
        'goal_level',
        'created_at',
        'updated_at',
      ],
      groups: ['id', 'name', 'owner_id', 'created_at', 'updated_at'],
      group_members: ['id', 'group_id', 'user_id', 'created_at', 'updated_at'],
      group_habits: ['id', 'group_id', 'habit_id', 'created_at', 'updated_at'],
    };
    for (const [table, expected] of Object.entries(columns)) {
      const result = await db.execute(`PRAGMA table_info("${table}")`);
      const actual = result.rows.map((row) => row.name);
      if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(
          `Migrated ${table} columns differ from src/db/schema.ts: ${actual}`,
        );
      if (table === 'goals') {
        for (const name of ['level', 'target_value', 'unit', 'description']) {
          if (result.rows.find((row) => row.name === name)?.notnull !== 1)
            throw new Error(`Migrated goals.${name} must be NOT NULL`);
        }
      }
    }
  } finally {
    db.close();
  }
}

async function assertFree(port) {
  await new Promise((res, rej) => {
    const server = createServer();
    server.once('error', () =>
      rej(
        new Error(
          `Port ${port} is occupied; stop that service before running E2E tests.`,
        ),
      ),
    );
    server.listen(port, '127.0.0.1', () => server.close(res));
  });
}

async function ready(url, child, allowNotFound = false) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null)
      throw new Error(`${url} process exited before it was ready`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok || (allowNotFound && response.status === 404)) return;
    } catch {
      // The service is still starting.
    }
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error(`${url} did not become ready`);
}

async function cleanup() {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // Already exited.
    }
  }
  let containerStopped = !containerStarted;
  if (containerStarted) {
    try {
      execFileSync('docker', ['rm', '-f', container], {
        stdio: 'ignore',
        timeout: 15_000,
      });
      containerStopped = true;
    } catch {
      console.error(
        `Could not stop E2E container ${container}; stop it manually.`,
      );
    }
  }
  if (volumeCreated && containerStopped) {
    try {
      execFileSync('docker', ['volume', 'rm', volume], { stdio: 'ignore' });
    } catch {
      console.error(
        `Could not remove E2E volume ${volume}; remove it manually.`,
      );
    }
  }
}

process.on('SIGINT', () => {
  void cleanup().then(() => process.exit(130));
});
process.on('SIGTERM', () => {
  void cleanup().then(() => process.exit(143));
});

try {
  await Promise.all([8080, 8787, 3001].map(assertFree));
  run('docker', ['volume', 'create', volume]);
  volumeCreated = true;
  run('docker', [
    'run',
    '-d',
    '--name',
    container,
    '-p',
    '127.0.0.1:8080:8080',
    '-v',
    `${volume}:/var/lib/sqld`,
    '-e',
    'SQLD_NODE=primary',
    '-e',
    'SQLD_HTTP_LISTEN_ADDR=0.0.0.0:8080',
    '-e',
    'SQLD_DB_PATH=/var/lib/sqld/iku.db',
    image,
  ]);
  containerStarted = true;
  await ready(databaseUrl, undefined, true);

  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    DATABASE_AUTH_TOKEN: 'local-e2e-token',
    FRONTEND_URLS: 'http://localhost:3001',
    JWT_SECRET: 'local-e2e-only-secret-do-not-use-in-production',
    BREVO_API_KEY: 'local-e2e-no-mail',
    BREVO_FROM_EMAIL: 'e2e@example.test',
    PORT: '8787',
    APIKEY: 'local-e2e-only',
    APP_ENV: 'development',
    DB_SEEDING: 'false',
    DB_MIGRATING: 'false',
  };
  // Never migrate an externally supplied URL: the only destination is our own local container.
  run('pnpm', ['exec', 'drizzle-kit', 'migrate'], { cwd: backend, env });
  await checkSchema();

  const worker = start(
    'pnpm',
    [
      'exec',
      'wrangler',
      'dev',
      '--config',
      'wrangler.e2e.toml',
      '--env-file',
      'e2e.env',
      '--ip',
      '127.0.0.1',
      '--port',
      '8787',
      '--var',
      `DATABASE_URL:${databaseUrl}`,
      '--var',
      'DATABASE_AUTH_TOKEN:local-e2e-token',
    ],
    backend,
    env,
  );
  const vite = start(
    'pnpm',
    ['exec', 'vite', '--host', 'localhost', '--port', '3001', '--strictPort'],
    frontend,
    {
      ...process.env,
      VITE_PUBLIC_POSTHOG_KEY: '',
      VITE_PUBLIC_POSTHOG_HOST: '',
      VITE_SENTRY_DSN: '',
    },
  );
  await Promise.all([
    ready('http://localhost:8787/', worker),
    ready('http://localhost:3001/', vite),
  ]);
  run('pnpm', ['exec', 'playwright', 'test', ...testArgs], {
    cwd: frontend,
    env: {
      ...process.env,
      PRAVAH_E2E: 'true',
      ...(slowMo === undefined ? {} : { PRAVAH_E2E_SLOW_MO: String(slowMo) }),
    },
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await cleanup();
}
