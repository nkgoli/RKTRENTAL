import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { collided, untilClear } from '@/lib/db/collided';
import { connect, inTheOpen } from '@/lib/db/connect';

/** This database's address, with more to say. */
function address(says: Record<string, string>) {
  const url = new URL(process.env.DATABASE_URL!);
  for (const [name, value] of Object.entries(says)) url.searchParams.set(name, value);
  return url.toString();
}
const failure = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => error,
  );
/** Both have come this far before either goes on. */
function meeting(people: number) {
  let all = () => {};
  const met = new Promise<void>((done) => (all = done));
  return () => {
    if (!--people) all();
    return met;
  };
}

describe('without an address', () => {
  it('says what is missing, and only when somebody asks for something', async () => {
    vi.stubEnv('DATABASE_URL', '');
    const client = connect();
    await expect(client.organization.count()).rejects.toThrow('database-url-is-not-set');
    vi.unstubAllEnvs();
  });
});

it('notices a way to another computer that nobody asked to encrypt', () => {
  const says = (rest: string) => inTheOpen(`postgresql://app:secret@${rest}`);
  expect(says('db.example.com/app?schema=public')).toBe(true);
  expect(says('10.0.0.5:5432/app')).toBe(true);
  expect(says('db.example.com/app?sslmode=verify-full')).toBe(false);
  expect(says('db.example.com/app?sslmode=disable')).toBe(false);
  expect(says('localhost:5432/app')).toBe(false);
  expect(says('127.0.0.1:5432/app')).toBe(false);
  expect(says('db/app')).toBe(false);
  expect(inTheOpen('')).toBe(false);
});

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('the connection (PostgreSQL)', () => {
  const [here, there] = [connect(), connect()];
  const names = ['a', 'b'].map((name) => `meet-${name}-${randomUUID()}`);
  beforeAll(() =>
    here.organization.createMany({ data: names.map((id) => ({ id, name: 'Meet' })) }),
  );
  afterAll(async () => {
    await here.organization.deleteMany({ where: { id: { in: names } } });
    await Promise.all([here.$disconnect(), there.$disconnect()]);
  });

  it('finds our tables in the schema that the address names', async () => {
    const schema = `Other-${randomUUID().slice(0, 8)}`;
    const client = connect(address({ schema }));
    await here.$executeRawUnsafe(`create schema "${schema}"`);
    try {
      await client.$executeRawUnsafe('create table "Organization" (id text, name text)');
      await client.$executeRaw`insert into "Organization" values ('only', 'Only one')`;
      expect(await client.organization.findMany({ select: { id: true, name: true } })).toEqual([
        { id: 'only', name: 'Only one' },
      ]);
    } finally {
      await here.$executeRawUnsafe(`drop schema "${schema}" cascade`);
      await client.$disconnect();
    }
  });

  it('opens as many connections, and waits as long for one, as the address says', async () => {
    const client = connect(address({ connection_limit: '1', pool_timeout: '1' }));
    try {
      const from = Date.now();
      const error = await client.$transaction(() => failure(client.organization.count()), {
        timeout: 10_000,
      });
      expect(error).toBeInstanceOf(Error);
      expect(Date.now() - from).toBeGreaterThan(900);
      expect(Date.now() - from).toBeLessThan(5000);
      expect(await client.organization.count()).toBeGreaterThan(0);
    } finally {
      await client.$disconnect();
    }
  });

  const strictly = { isolationLevel: 'Serializable', timeout: 15_000 } as const;
  const read = (tx: Prisma.TransactionClient) =>
    tx.organization.findMany({ where: { id: { in: names } } });
  const rename = (tx: Prisma.TransactionClient, id: string) =>
    tx.organization.update({ where: { id }, data: { name: 'New' } });

  it.each([
    [
      'our SQL',
      (tx: Prisma.TransactionClient) =>
        tx.$executeRaw`UPDATE "Organization" SET "name" = 'Raw' WHERE "id" = ${names[0]}`,
    ],
    ['one of Prisma’s queries', (tx: Prisma.TransactionClient) => rename(tx, names[0])],
  ])('knows a collision in %s', async (_, write) => {
    const error = await failure(
      here.$transaction(async (tx) => {
        await read(tx);
        await there.$transaction((other) => rename(other, names[0]), strictly);
        await write(tx);
      }, strictly),
    );
    expect(error).toBeInstanceOf(Error);
    expect(collided(error)).toBe(true);
  });

  it('knows a collision that only shows when the transaction ends', async () => {
    const haveRead = meeting(2);
    const first = here.$transaction(async (tx) => {
      await read(tx);
      await haveRead();
      await rename(tx, names[0]);
    }, strictly);
    const second = there.$transaction(async (tx) => {
      await read(tx);
      await haveRead();
      await rename(tx, names[1]);
      await first;
    }, strictly);
    const error = await failure(second);
    expect(error).toBeInstanceOf(Error);
    expect(collided(error)).toBe(true);
  });

  it('takes nothing else for a collision', async () => {
    const taken = await failure(
      here.organization.create({ data: { id: names[0], name: 'Again' } }),
    );
    expect(taken).toBeInstanceOf(Error);
    expect(collided(taken)).toBe(false);
    expect(collided(await failure(here.$executeRaw`SELECT 1 / 0`))).toBe(false);
    expect(collided(new Error('Something else'))).toBe(false);
    expect(collided(null)).toBe(false);
  });

  it('starts over until nobody is in the way any more', async () => {
    let tries = 0;
    const name = await untilClear(() => {
      tries += 1;
      return here.$transaction(async (tx) => {
        await read(tx);
        // Twice somebody else is quicker.
        if (tries < 3) await there.$transaction((other) => rename(other, names[0]), strictly);
        return (await rename(tx, names[0])).name;
      }, strictly);
    });
    expect([name, tries]).toEqual(['New', 3]);
  });
});

describe('starting over', () => {
  const failing = (error: unknown) => vi.fn(() => Promise.reject(error));
  const collision = { code: 'P2034' };

  it('gives whoever is in the way a moment, and gives up in the end', async () => {
    const run = failing(collision);
    const from = performance.now();
    expect(await failure(untilClear(run, { tries: 3 }))).toBe(collision);
    expect(run).toHaveBeenCalledTimes(3);
    // At least 10 and 20 milliseconds, as far as a timer is exact.
    expect(performance.now() - from).toBeGreaterThan(28);
  });

  it('does so for nothing else, unless it is told to', async () => {
    const taken = { code: 'P2002' };
    const run = failing(taken);
    expect(await failure(untilClear(run))).toBe(taken);
    expect(run).toHaveBeenCalledTimes(1);
    const again = (error: unknown) => error === taken;
    expect(await failure(untilClear(run, { tries: 2, again }))).toBe(taken);
    expect(run).toHaveBeenCalledTimes(3);
  });
});
