import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { SETTINGS_PROVIDER } from '@/lib/integrations/settings';
import { NOTICE_KINDS, type NoticeKind } from './kinds';

/** The emails that go out by themselves: since when, and by whose choice. */
export type NoticeSettings = Partial<Record<NoticeKind, { since: Date; by: string }>>;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Out of what is stored with the email settings. Anything unreadable counts as off. */
export function readNotices(settings: unknown): NoticeSettings {
  const stored = record(record(settings).notices);
  return Object.fromEntries(
    NOTICE_KINDS.flatMap((kind) => {
      const { since, by } = record(stored[kind]);
      const from = new Date(typeof since === 'string' ? since : Number.NaN);
      return typeof by === 'string' && !Number.isNaN(from.getTime())
        ? [[kind, { since: from, by }]]
        : [];
    }),
  );
}

const row = (organizationId: string) => ({
  organizationId_kind_provider: {
    organizationId,
    kind: 'EMAIL' as const,
    provider: SETTINGS_PROVIDER,
  },
});

export async function noticeSettings(
  organizationId: string,
  client: Pick<PrismaClient, 'providerConnection'> = db,
): Promise<NoticeSettings> {
  const stored = await client.providerConnection.findUnique({
    where: row(organizationId),
    select: { settings: true },
  });
  return readNotices(stored?.settings);
}

/** Turns one kind on or off for the organization. On again starts over from now. */
export async function setNotice(
  { organizationId, subjectId }: { organizationId: string; subjectId: string },
  kind: NoticeKind,
  on: boolean,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    // Two switches pressed at once are two changes of the same row.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`notices:${organizationId}`}))`;
    const where = row(organizationId);
    const stored = await tx.providerConnection.findUnique({ where });
    const settings = record(stored?.settings);
    const { [kind]: before, ...others } = record(settings.notices);
    if (on && before) return;
    const next = {
      ...settings,
      notices: on ? { ...others, [kind]: { since: now.toISOString(), by: subjectId } } : others,
    } as Prisma.InputJsonObject;
    await tx.providerConnection.upsert({
      where,
      create: { ...where.organizationId_kind_provider, settings: next },
      update: { settings: next },
    });
  });
}

/** Every organization that has something turned on. */
export async function organizationsWithNotices(
  client: Pick<PrismaClient, 'providerConnection'> = db,
): Promise<string[]> {
  const rows = await client.providerConnection.findMany({
    where: { kind: 'EMAIL', provider: SETTINGS_PROVIDER },
    select: { organizationId: true, settings: true },
  });
  return rows
    .filter(({ settings }) => Object.keys(readNotices(settings)).length)
    .map(({ organizationId }) => organizationId);
}
