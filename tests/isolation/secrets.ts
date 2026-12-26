import { Prisma } from '@prisma/client';

type Client = Pick<Prisma.TransactionClient, '$queryRawUnsafe'>;

const ownerOf: Record<string, string> = {
  Organization: 't.id',
  ApplicationInvitationAttempt:
    '(SELECT i."organizationId" FROM "ApplicationInvitation" i WHERE i.id = t."invitationId")',
};
/** Belongs to nobody yet. */
const NOBODYS = ['SignUp'];
/** Every table, and how to tell whose its rows are. */
export const TABLES = Prisma.dmmf.datamodel.models
  .filter(({ name }) => !NOBODYS.includes(name))
  .map(({ name, dbName, fields }) => {
    const has = (field: string) => fields.some((one) => one.name === field);
    const org = ownerOf[name] ?? (has('organizationId') ? 't."organizationId"' : '');
    if (!org) throw new Error(`Say which landlord the rows of ${name} belong to.`);
    const amounts = fields.filter(({ type }) => type === 'Decimal').map((one) => one.name);
    return { name, table: `"${dbName ?? name}"`, org, hasId: has('id'), amounts };
  });

/** Every table of these landlords that has something in it, each as one short sum. */
export async function sumsOf(client: Client, landlords: string[]): Promise<Map<string, string>> {
  const sums = await client.$queryRawUnsafe<{ key: string; sum: string }[]>(
    TABLES.map(
      ({ name, table, org }) =>
        `SELECT org || ' ${name}' AS key, md5(string_agg(line, '|' ORDER BY line)) AS sum
         FROM (SELECT ${org} AS org, t::text AS line FROM ${table} t) x WHERE org = ANY($1) GROUP BY org`,
    ).join(' UNION ALL '),
    landlords,
  );
  return new Map(sums.map(({ key, sum }) => [key, sum]));
}

/** What nobody but this landlord's people may see: ids, the word in all texts, odd amounts. */
export async function secretsOf(
  client: Client,
  { organizationId, word }: { organizationId: string; word: string },
) {
  const ids = await client.$queryRawUnsafe<{ id: string }[]>(
    TABLES.filter(({ hasId }) => hasId)
      .map(({ table, org }) => `SELECT t.id FROM ${table} t WHERE ${org} = $1`)
      .join(' UNION '),
    organizationId,
  );
  const sums = await client.$queryRawUnsafe<{ sum: string }[]>(
    TABLES.flatMap(({ table, org, amounts }) =>
      amounts.map(
        (name) =>
          `SELECT t."${name}"::text AS sum FROM ${table} t WHERE ${org} = $1 AND t."${name}" % 1 <> 0`,
      ),
    ).join(' UNION '),
    organizationId,
  );
  const amounts = sums.map(({ sum }) => sum).filter((sum) => Number(sum) > 100);
  const inTexts = word.toLowerCase();
  return { word: inTexts, texts: [inTexts], ids: ids.map(({ id }) => id), amounts };
}
export type Secrets = Awaited<ReturnType<typeof secretsOf>>;

/** The secrets in a text, other than what was sent there to begin with. */
export function secretsIn(text: string, secrets: Secrets, sent: Iterable<string> = []): string[] {
  let rest = text;
  for (const one of sent) if (one) rest = rest.replaceAll(one, '');
  const plain = rest.toLowerCase().replaceAll(',', '');
  return [
    ...secrets.texts.filter((one) => plain.includes(one.replaceAll(',', ''))),
    ...secrets.ids.filter((id) => rest.includes(id)),
    ...secrets.amounts.filter((sum) =>
      [sum, sum.replace('.', '')].some((one) =>
        new RegExp(`(?<![\\w.])${one.replace('.', '\\.')}(?![\\w])`).test(plain),
      ),
    ),
  ];
}
