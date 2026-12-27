import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

/** Nobody answers there, and the error names what is missing. */
const NOWHERE = 'postgresql://database-url-is-not-set.invalid';

/**
 * The way to the database at `address`. Besides what the driver knows by itself, the address can
 * say `schema`, `connection_limit` and `pool_timeout` (in seconds).
 */
export function database(address = process.env.DATABASE_URL || NOWHERE) {
  const says = new URLSearchParams(URL.canParse(address) ? new URL(address).search : '');
  const number = (name: string, otherwise: number) => {
    const value = says.get(name);
    return value && Number.isFinite(Number(value)) ? Number(value) : otherwise;
  };
  const schema = says.get('schema') || 'public';
  return new PrismaPg(
    {
      connectionString: address,
      max: number('connection_limit', 10),
      connectionTimeoutMillis: 1000 * number('pool_timeout', number('connect_timeout', 10)),
      idleTimeoutMillis: 5 * 60_000,
      // A script ends with its work, even if it leaves a connection open.
      allowExitOnIdle: true,
      // Our own SQL names tables without their schema.
      ...(schema !== 'public' && { options: `-c search_path="${schema}"` }),
    },
    { schema },
  );
}

/** A client for the database at `address`, or at DATABASE_URL. */
export const connect = (address?: string): PrismaClient =>
  new PrismaClient({ adapter: database(address) });

/** Whether the database is on another computer and its address doesn't ask for encryption. */
export function inTheOpen(address = process.env.DATABASE_URL ?? '') {
  if (!URL.canParse(address)) return false;
  const { hostname, searchParams: says } = new URL(address);
  // A name without a dot is this computer, or a container next to this one.
  const near = !hostname.includes('.') || hostname.startsWith('127.');
  return !near && !says.has('sslmode') && !says.has('ssl');
}
