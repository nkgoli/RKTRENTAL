import type { PrismaClient } from '@prisma/client';

/**
 * Runs a test in one transaction that is never committed: signing records cannot be deleted
 * afterwards. Transactions inside it still undo their own work when they fail.
 */
export async function rolledBack(
  client: PrismaClient,
  run: (client: PrismaClient) => Promise<void>,
): Promise<void> {
  const undo = new Error('undo');
  let nested = 0;
  await client
    .$transaction(
      async (tx) => {
        const inner = new Proxy(tx, {
          get(target, key) {
            if (key !== '$transaction') return Reflect.get(target, key);
            return async (work: unknown) => {
              if (typeof work !== 'function') return Promise.all(work as Promise<unknown>[]);
              const name = `nested_${++nested}`;
              await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
              try {
                const result = await work(inner);
                await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
                return result;
              } catch (error) {
                await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
                throw error;
              }
            };
          },
        }) as unknown as PrismaClient;
        await run(inner);
        throw undo;
      },
      { maxWait: 10000, timeout: 60000 },
    )
    .catch((error: unknown) => {
      if (error !== undo) throw error;
    });
}
