// Runs the Playwright suites against one database with the sample data and one Next.js server.
// Without DATABASE_URL it starts the embedded Postgres (ROCKETRENTAL_DB_PORT, default 5432) in a
// throwaway directory, so every run starts from fresh sample data.
// The tests add, change and leave data behind. A database named by DATABASE_URL is therefore only
// used when E2E_THROWAWAY_DATABASE=1 says that nothing in it is needed; start with an empty one.
// E2E_SERVER=built tests the finished build (`npm run build` first) instead of the dev server.
// Extra arguments are passed to `playwright test` (e.g. `npm run test:e2e -- --project=leases`).
//
// The server is started here, not via Playwright's `webServer` block: Next spawns a `next-server`
// child that Playwright does not reap, which used to leave a listener behind after the run. This
// script owns the server and kills its whole process tree on every exit path.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbPort = process.env.ROCKETRENTAL_DB_PORT ?? '5432';
const port = process.env.PORT ?? '3000';
const baseURL = `http://127.0.0.1:${port}`;
const command = process.env.E2E_SERVER === 'built' ? 'start' : 'dev';
if (process.env.DATABASE_URL && process.env.E2E_THROWAWAY_DATABASE !== '1') {
  console.error(
    '[e2e] These tests change the database in DATABASE_URL and leave test data in it. ' +
      'Unset DATABASE_URL to use a temporary one, or set E2E_THROWAWAY_DATABASE=1 if nothing in it is needed.',
  );
  process.exit(1);
}
const env = {
  ...process.env,
  DATABASE_URL:
    process.env.DATABASE_URL ??
    `postgresql://rocketrental:rocketrental@localhost:${dbPort}/rocketrental?schema=public`,
  E2E_THROWAWAY_DATABASE: '1',
  ROCKETRENTAL_DB_PORT: dbPort,
  ROCKETRENTAL_AUTH_SECRET:
    process.env.ROCKETRENTAL_AUTH_SECRET ?? 'e2e-only-secret-not-for-production-use-0123456789',
  ROCKETRENTAL_SANDBOX: process.env.ROCKETRENTAL_SANDBOX ?? 'true',
  ROCKETRENTAL_AUTH_COOKIE_SECURE: process.env.ROCKETRENTAL_AUTH_COOKIE_SECURE ?? 'false',
};
const node = process.execPath;
const bin = (...p) => path.join(root, 'node_modules', ...p);

/** Kill a child and its whole process tree (Next dev spawns a server child). */
function killTree(child) {
  if (!child || child.pid === undefined) return;
  if (child.exitCode !== null || child.signalCode) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // already gone
      }
    }
  }
}

async function waitForServer(server) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Next server exited (${server.exitCode})`);
    try {
      const res = await fetch(`${baseURL}/sign-in`);
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Timed out waiting for the Next server');
}

function run(label, args, extraEnv = {}) {
  console.log(`[e2e] ${label}`);
  const r = spawnSync(node, args, { cwd: root, env: { ...env, ...extraEnv }, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${label} failed (exit ${r.status})`);
}

let db;
let dbDir;
let server;
function finish(code) {
  killTree(server);
  server = undefined;
  killTree(db);
  db = undefined;
  if (dbDir) setTimeout(() => rmSync(dbDir, { recursive: true, force: true }), 1500).unref?.();
  process.exit(code);
}
process.on('SIGINT', () => finish(130));
process.on('SIGTERM', () => finish(143));

try {
  if (!process.env.DATABASE_URL) {
    const install = spawnSync('npm install --prefix prisma', {
      cwd: root,
      shell: true,
      stdio: 'inherit',
    });
    if (install.status !== 0) throw new Error('npm install --prefix prisma failed');
    console.log('[e2e] starting embedded Postgres');
    dbDir = mkdtempSync(path.join(os.tmpdir(), 'rocketrental-e2e-'));
    db = spawn(node, ['--import', './prisma/os-userinfo.mjs', 'prisma/local-postgres.mjs'], {
      cwd: root,
      env: { ...env, ROCKETRENTAL_DB_DIR: dbDir },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    await new Promise((resolve, reject) => {
      db.stdout.on('data', (chunk) => {
        if (String(chunk).includes('Local PostgreSQL ready')) resolve();
      });
      db.on('exit', (c) => reject(new Error(`Postgres exited early (${c})`)));
    });
  }
  run('migrate', [bin('prisma', 'build', 'index.js'), 'migrate', 'deploy']);
  run(
    'seed',
    ['--import', './prisma/os-userinfo.mjs', '--import', 'tsx', 'prisma/seed.ts'],
    { NODE_ENV: 'development' },
  );
  console.log(`[e2e] starting next ${command} on ${baseURL}`);
  server = spawn(node, [bin('next', 'dist', 'bin', 'next'), command, '-p', String(port)], {
    cwd: root,
    env: {
      ...env,
      PORT: String(port),
      MOCK_WEBHOOK_SECRET: env.MOCK_WEBHOOK_SECRET ?? 'dev-webhook-secret',
      // Of the stand-in for Stripe that tests/payments/online.spec.ts starts.
      STRIPE_SECRET_KEY: 'sk_test_stand_in',
      STRIPE_WEBHOOK_SECRET: 'whsec_stand_in',
      STRIPE_API_BASE: `http://127.0.0.1:${Number(port) + 1000}`,
    },
    stdio: 'inherit',
    detached: process.platform !== 'win32',
  });
  await waitForServer(server);
  // PLAYWRIGHT_BASE_URL tells playwright.config.ts not to start a second server.
  const result = spawnSync(
    node,
    [bin('@playwright', 'test', 'cli.js'), 'test', ...process.argv.slice(2)],
    { cwd: root, env: { ...env, PLAYWRIGHT_BASE_URL: baseURL, PORT: String(port) }, stdio: 'inherit' },
  );
  finish(result.status ?? 1);
} catch (error) {
  console.error(`[e2e] ${error.message}`);
  finish(1);
}
