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
