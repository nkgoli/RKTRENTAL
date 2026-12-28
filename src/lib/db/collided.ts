import { setTimeout as wait } from 'node:timers/promises';

type Answer = { kind?: string };
type Told = { code?: string; cause?: Answer; meta?: { driverAdapterError?: { cause?: Answer } } };

/**
 * Whether two transactions were in each other's way, so that this one can simply start over. Prisma
 * tells it in one way about its own queries, in another about our SQL, and in a third if it only
 * shows when the transaction ends.
 */
export function collided(error: unknown) {
  const { code, cause, meta } = (error ?? {}) as Told;
  const answer = meta?.driverAdapterError?.cause ?? cause;
  return code === 'P2034' || answer?.kind === 'TransactionWriteConflict';
}

/**
 * Runs a transaction, and starts over whenever another one was in its way. Before that it waits a
 * moment, longer each time: the other one may not be done yet.
 */
export async function untilClear<T>(
  run: () => Promise<T>,
  { tries = 7, again = collided }: { tries?: number; again?: (error: unknown) => boolean } = {},
): Promise<T> {
  for (let tried = 1; ; tried += 1)
    try {
      return await run();
    } catch (error) {
      if (tried === tries || !again(error)) throw error;
      await wait(5 * 2 ** tried * (1 + Math.random()));
    }
}
