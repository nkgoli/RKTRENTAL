import type { Prisma, PrismaClient } from '@prisma/client';
import { expect, vi } from 'vitest';

/**
 * Asks for something while somebody else is still at work, lets them finish once it waits for them, and
 * returns what it is answered then. It needs a connection of its own.
 */
export async function whileOpen<T>(
  client: PrismaClient,
  work: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ask: () => Promise<T>,
): Promise<T> {
  const { answer } = await client.$transaction(
    async (tx) => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS "pid"`;
      await work(tx);
      const asked = ask();
      await vi.waitFor(
        async () =>
          expect(
            await client.$queryRaw`
              SELECT "pid" FROM pg_stat_activity WHERE ${pid} = ANY(pg_blocking_pids("pid"))`,
          ).toHaveLength(1),
        { timeout: 10_000 },
      );
      return { answer: asked };
    },
    { timeout: 20_000 },
  );
  return answer;
}
