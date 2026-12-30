import type { Prisma, PrismaClient } from '@prisma/client';

/**
 * A client whose transactions are steps of the one it is in. They share its connection, so those that
 * begin at the same time take turns.
 */
function within(tx: Prisma.TransactionClient, names: { last: number }): PrismaClient {
  let before: Promise<unknown> = Promise.resolve();
  const step = async (work: (client: PrismaClient) => Promise<unknown>) => {
    const name = `nested_${++names.last}`;
    await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
    try {
      const result = await work(within(tx, names));
      await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (error) {
      await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
      throw error;
    }
  };
  return new Proxy(tx, {
    get(target, key) {
      if (key !== '$transaction') return Reflect.get(target, key);
      return (work: unknown) => {
        if (typeof work !== 'function') return Promise.all(work as Promise<unknown>[]);
        const result = before.then(() => step(work as Parameters<typeof step>[0]));
        before = result.catch(() => undefined);
        return result;
      };
    },
  }) as unknown as PrismaClient;
}

/**
 * Runs a test in one transaction that is never committed: signing records cannot be deleted
 * afterwards. Transactions inside it still undo their own work when they fail.
 */
export async function rolledBack(
  client: PrismaClient,
  run: (client: PrismaClient) => Promise<void>,
): Promise<void> {
  const undo = new Error('undo');
  await client
    .$transaction(
      async (tx) => {
        await run(within(tx, { last: 0 }));
        throw undo;
      },
      { maxWait: 10000, timeout: 60000 },
    )
    .catch((error: unknown) => {
      if (error !== undo) throw error;
    });
}

/** An email that is there already is refused, which would end the transaction all of it runs in. */
export const keepsGoing = (client: PrismaClient) => {
  const mails = new Proxy(client.emailDelivery, {
    get: (target, name) =>
      name === 'create'
        ? (args: never) => client.$transaction((tx) => tx.emailDelivery.create(args))
        : Reflect.get(target, name),
  });
  return new Proxy(client, {
    get: (target, name) => (name === 'emailDelivery' ? mails : Reflect.get(target, name)),
  });
};
