import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PrismaClient, Prisma } from '@prisma/client';
import { vi } from 'vitest';
import {
  createSessionToken,
  SESSION_COOKIE,
  verifySessionToken,
  type AuthRole,
} from '@/lib/auth/session';
import { connect } from '@/lib/db/connect';
import { secretsIn, secretsOf, sumsOf, TABLES } from './secrets';

/**
 * The app on a real database, with a real sign-in, but without its server. Everything happens in one
 * transaction that is never committed: signing records can't be deleted afterwards. What somebody tried
 * is undone before the next one tries.
 */

type Work<T = unknown> = () => Promise<T>;
const RUN = Symbol('run');
type Call = PromiseLike<unknown> & { [RUN]: Work };

let open: Prisma.TransactionClient | undefined;
const tx = () => {
  if (!open) throw new Error('No transaction is open.');
  return open as unknown as Record<string, unknown>;
};
const sql = (statement: string) => (open as Prisma.TransactionClient).$executeRawUnsafe(statement);

let points = 0;
/** What fails undoes its own work and nothing else, as it would by itself. */
async function undoable<T>(work: Work<T>): Promise<T> {
  const point = `step_${++points}`;
  await sql(`SAVEPOINT ${point}`);
  try {
    const result = await work();
    await sql(`RELEASE SAVEPOINT ${point}`);
    return result;
  } catch (error) {
    await sql(`ROLLBACK TO SAVEPOINT ${point}`);
    throw error;
  }
}

const running = new AsyncLocalStorage<true>();
let last: Promise<unknown> = Promise.resolve();
/** One after the other: savepoints don't stand side by side. */
function inTurn<T>(work: Work<T>): Promise<T> {
  const turn = last.then(() => running.run(true, work));
  last = turn.catch(() => undefined);
  return turn;
}

let began = 0;
let trying = false;
/** While the clock is stopped, setting up moves it on, so that what came last is also the newest. */
function moment() {
  if (!trying && vi.isFakeTimers()) vi.setSystemTime(Date.now() + 1);
}

const READS = /^(find|count|aggregate|groupBy)/;
/** Like Prisma's own, a call that starts once somebody waits for it. */
function call(work: Work, reads: boolean): Call {
  const inside = running.getStore();
  let started: Promise<unknown> | undefined;
  const start = () => {
    if (!started && !reads) moment();
    return (started ??= inside ? work() : inTurn(reads ? work : () => undoable(work)));
  };
  const lazy = {
    [RUN]: work,
    then: (done: never, failed: never) => start().then(done, failed),
    catch: (failed: never) => start().catch(failed),
    finally: (always: never) => start().finally(always),
  };
  return lazy as unknown as Call;
}

function transaction(work: ((client: PrismaClient) => Promise<unknown>) | Call[]) {
  const all = async () => {
    if (typeof work === 'function') return work(db);
    const results: unknown[] = [];
    for (const one of work) results.push(await one[RUN]());
    return results;
  };
  return running.getStore() ? undoable(all) : inTurn(() => undoable(all));
}

type Method = (...args: unknown[]) => Promise<unknown>;
/** The app's database client. Some files keep it, or a table of it, from the moment they load. */
export const db = new Proxy({} as PrismaClient, {
  get(_, table) {
    if (typeof table !== 'string') return undefined;
    if (table === '$transaction') return transaction;
    if (table.startsWith('$'))
      return (...args: unknown[]) => call(() => (tx()[table] as Method)(...args), false);
    return new Proxy(
      {},
      {
        get: (_target, method) =>
          typeof method === 'string'
            ? (...args: unknown[]) =>
                call(
                  () => (tx()[table] as Record<string, Method>)[method](...args),
                  READS.test(method),
                )
            : undefined,
      },
    );
  },
});

const jar = new Map<string, string>();
const later: Work[] = [];
/** What Next.js knows about a request, for the files that ask it. */
export const request = {
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () =>
    new Headers({ host: 'rentals.example', origin: ORIGIN, 'x-real-ip': '203.0.113.7' }),
  after: (work: Work | Promise<unknown>) =>
    void later.push(typeof work === 'function' ? work : () => work),
};
export const ORIGIN = 'https://rentals.example';

async function signIn(userId: string | null) {
  jar.clear();
  if (!userId) return;
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    include: { tenant: { select: { id: true } } },
  });
  const token = await createSessionToken({
    subjectId: user.id,
    organizationId: user.organizationId,
    authVersion: user.updatedAt.getTime(),
    email: user.email,
    name: user.name,
    role: user.role as AuthRole,
    tenantId: user.tenant?.id,
  });
  jar.set(SESSION_COOKIE, token);
}

const rows = <T>(query: string, ...values: unknown[]) =>
  (open as Prisma.TransactionClient).$queryRawUnsafe<T[]>(query, ...values);

let files = '';
let kept = '';
async function filesOf(folder: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    const sum = createHash('sha1')
      .update(await readFile(full))
      .digest('hex');
    found.set(path.relative(folder, full), sum);
  }
  return found;
}

/** Every table and every file of these landlords, each as one short sum. */
async function picture(landlords: string[]): Promise<Map<string, string>> {
  const seen = await sumsOf(open as Prisma.TransactionClient, landlords);
  for (const [name, sum] of await filesOf(files))
    seen.set(`${name.split(path.sep)[1]} ${name}`, sum);
  return seen;
}

/** What an answer looks like to whoever asked: all of it, as text. */
async function spelled(answer: unknown): Promise<string> {
  if (!(answer instanceof Response))
    return (
      JSON.stringify(answer, (_, value) => (typeof value === 'bigint' ? `${value}` : value)) ?? ''
    );
  const head = [...answer.headers].map(([name, value]) => `${name}: ${value}`);
  const body = Buffer.from(await answer.arrayBuffer()).toString('latin1');
  return [answer.status, ...head, body].join('\n');
}

export type Outcome = {
  answer: string;
  /** It ended on an error page. */
  crashed: boolean;
  /** The tables and files that are different now, by landlord. */
  changed: (organizationId: string) => string[];
  /** All rows of the tables that are different now. */
  rowsNow: string;
};

/** Lets somebody try something, looks at what became of it, and undoes it. */
export async function attempt(
  as: string | null,
  what: Work,
  landlords: string[],
): Promise<Outcome> {
  trying = true;
  await signIn(as);
  const token = jar.get(SESSION_COOKIE);
  const before = await picture(landlords);
  await sql('SAVEPOINT attempt');
  let answer = '';
  let crashed = false;
  try {
    answer = await spelled(await what());
  } catch (error) {
    // Next.js throws to lead somebody elsewhere, or to say that there is no such page.
    const digest = String((error as { digest?: string }).digest ?? '');
    crashed = !digest.startsWith('NEXT_');
    answer = crashed ? `${error}` : decodeURIComponent(digest);
  }
  while (later.length) await later.shift()!();
  await last;
  // Whoever they are signed in as now is part of the answer, if that has changed.
  if (jar.get(SESSION_COOKIE) !== token)
    answer += `\n${JSON.stringify(await verifySessionToken(jar.get(SESSION_COOKIE)))}`;
  const after = await picture(landlords);
  const changes = [...new Set([...before.keys(), ...after.keys()])].filter(
    (key) => before.get(key) !== after.get(key),
  );
  const changed = (organizationId: string) =>
    changes
      .filter((key) => key.startsWith(`${organizationId} `))
      .map((key) => key.slice(organizationId.length + 1));
  const [mine] = landlords;
  const rowsNow: string[] = [];
  for (const { name, table, org } of TABLES)
    if (changed(mine).includes(name))
      for (const { line } of await rows<{ line: string }>(
        `SELECT t::text AS line FROM ${table} t WHERE ${org} = $1`,
        mine,
      ))
        rowsNow.push(line);
  await sql('ROLLBACK TO SAVEPOINT attempt');
  if (changes.some((key) => key.includes(path.sep))) await putFilesBack();
  trying = false;
  return { answer, crashed, changed, rowsNow: rowsNow.join('\n') };
}

type Landlord = { organizationId: string; word: string };
/** What became of it, for the landlord it was about and for the other one. */
export async function happens(
  what: Work,
  about: Landlord,
  other: Landlord,
  { as = null, sent = '' }: { /** Who is signed in. */ as?: string | null; sent?: string } = {},
) {
  const secrets = await secretsOf(db, other);
  const ran = await attempt(as, what, [about.organizationId, other.organizationId]);
  return {
    answer: ran.answer,
    changed: ran.changed(about.organizationId),
    changedThere: ran.changed(other.organizationId),
    learned: secretsIn(`${ran.answer}\n${ran.rowsNow}`, secrets, [sent]),
  };
}

async function putFilesBack() {
  await rm(files, { recursive: true, force: true });
  await cp(kept, files, { recursive: true });
}

/** What is tried again later is tried at the same time as before. */
export function backInTime() {
  if (vi.isFakeTimers()) vi.setSystemTime(began);
}

/** From here on, what is on file is what every attempt starts with, at the time it all began. */
export async function keepFiles() {
  backInTime();
  await rm(kept, { recursive: true, force: true });
  await cp(files, kept, { recursive: true });
}

const database = connect();
let close = () => {};
let closed: Promise<unknown> = Promise.resolve();

export async function begin() {
  began = Date.now();
  files = await mkdtemp(path.join(tmpdir(), 'landlords-'));
  kept = `${files}-kept`;
  process.env.STORAGE_LOCAL_DIR = files;
  const undo = new Error('undo');
  await new Promise<void>((ready, failed) => {
    closed = database
      .$transaction(
        async (client) => {
          open = client;
          ready();
          await new Promise<void>((done) => (close = done));
          throw undo;
        },
        { maxWait: 10_000, timeout: 15 * 60_000 },
      )
      .catch((error: unknown) => {
        if (error !== undo) failed(error);
      });
  });
}

export async function end() {
  close();
  await closed;
  await database.$disconnect();
  await Promise.all([files, kept].map((one) => rm(one, { recursive: true, force: true })));
}
