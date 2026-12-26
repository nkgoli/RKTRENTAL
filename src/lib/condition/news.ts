import type { PrismaClient } from '@prisma/client';
import type { Person } from '@/lib/auth/person';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import type { OpenChannel } from '@/lib/mail/channel';
import { conditionMail } from '@/lib/mail/messages';
import { sendMail } from '@/lib/mail/send';
import { teamToTell } from '@/lib/mail/team';
import { noticeRecipients } from '@/lib/notifications/notices';
import { amountOf, AT_NAME, AT_WORD } from './core';

/** Tells the other side that somebody has confirmed how a home was, once a day at most. */
export async function tellConfirmed(
  { organizationId, side, name: who }: Person,
  reportId: string,
  channel: Pick<OpenChannel, 'origin' | 'transport'>,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<void> {
  const [report, photos, notes] = await Promise.all([
    client.conditionReport.findFirst({
      where: { id: reportId, organizationId },
      select: {
        leaseId: true,
        at: true,
        landlordOn: true,
        tenantOn: true,
        organization: { select: { name: true } },
        lease: {
          select: {
            unit: {
              select: { number: true, isImplicit: true, property: { select: { name: true } } },
            },
            tenants: {
              select: {
                tenant: {
                  select: {
                    name: true,
                    email: true,
                    emailRemindersEnabled: true,
                    user: {
                      select: { email: true, emailNotificationsEnabled: true, passwordHash: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    }),
    client.conditionEntry.count({ where: { room: { reportId }, text: null } }),
    client.conditionEntry.count({ where: { room: { reportId }, text: { not: null } } }),
  ]);
  // Somebody has added something in the meantime.
  if (!report || !(side === 'LANDLORD' ? report.landlordOn : report.tenantOn)) return;
  const { leaseId, at, lease, organization } = report;
  const both = Boolean(report.landlordOn && report.tenantOn);
  const landlord = side === 'TENANT';
  const page = landlord ? `/leases/${leaseId}/condition?` : `/condition?lease=${leaseId}&`;
  const readers = landlord
    ? (await teamToTell(organizationId, ['LEASING', 'REPAIRS'], null, client)).map((email) => ({
        email,
        name: '',
      }))
    : noticeRecipients(lease.tenants.map(({ tenant }) => tenant)).filter(({ login }) => login);
  for (const { name, email: recipient } of readers)
    await sendMail(
      {
        organizationId,
        kind: 'CONDITION',
        eventKey: `condition:${reportId}:${side}:${both ? 'both' : now.toISOString().slice(0, 10)}`,
        recipient,
        content: conditionMail({
          who,
          at: AT_NAME[at],
          amount: amountOf({ photos, notes }),
          both,
          landlord,
          path: `${page}at=${AT_WORD[at]}`,
          name,
          place: homeName(lease.unit),
          origin: channel.origin,
          from: landlord ? 'RocketRental' : organization.name,
        }),
      },
      { client, transport: channel.transport },
    );
}
