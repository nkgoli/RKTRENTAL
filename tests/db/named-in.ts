import type { PrismaClient } from '@prisma/client';

/** Every column in which an id still stands, as "Table.column", also within a longer text. */
export async function namedIn(client: PrismaClient, id: string): Promise<string[]> {
  const columns = await client.$queryRaw<{ table: string; column: string }[]>`
    SELECT table_name AS "table", column_name AS "column" FROM information_schema.columns
    WHERE table_schema = current_schema() AND data_type IN ('text', 'jsonb', 'ARRAY')
      AND table_name <> '_prisma_migrations'
    ORDER BY 1, 2`;
  const asked = columns.map(
    ({ table, column }) =>
      `SELECT '${table}.${column}' AS "at"
       WHERE EXISTS (SELECT 1 FROM "${table}" WHERE position($1 IN "${column}"::text) > 0)`,
  );
  const found = await client.$queryRawUnsafe<{ at: string }[]>(asked.join(' UNION ALL '), id);
  return found.map(({ at }) => at);
}

/** Every column that has to name one of the rows of a table, as the database itself keeps it. */
export const refersTo = async (client: PrismaClient, table: string): Promise<string[]> =>
  (
    await client.$queryRaw<{ at: string }[]>`
      SELECT DISTINCT format('%s.%s', source.relname, its.attname) AS "at"
      FROM pg_constraint rule
      JOIN pg_class source ON source.oid = rule.conrelid
      JOIN pg_class target ON target.oid = rule.confrelid
      JOIN LATERAL unnest(rule.conkey) AS key(num) ON true
      JOIN pg_attribute its ON its.attrelid = source.oid AND its.attnum = key.num
      WHERE rule.contype = 'f' AND target.relname = ${table} AND its.attname <> 'organizationId'
      ORDER BY 1`
  ).map(({ at }) => at);
