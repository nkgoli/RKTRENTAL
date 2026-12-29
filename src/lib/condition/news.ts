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

type Options = { client?: PrismaClient; now?: Date };
type Channel = Pick<OpenChannel, 'origin' | 'transport'>;

/** Tells the other side that somebody has confirmed how a home was, once a day at most. */
export const tellConfirmed = (
  person: Person,
  reportId: string,
  channel: Channel,
  options?: Options,
): Promise<void> => tell(person, reportId, false, channel, options);

/** Tells the tenants what was written down about them: that they signed it on paper. */
export const tellSigned = (
  person: Person,
  reportId: string,
  channel: Channel,
  options?: Options,
): Promise<void> => tell(person, reportId, true, channel, options);

async function tell(
  { organizationId, side, name: who }: Person,
  reportId: string,
  signed: boolean,
  channel: Channel,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const [report, photos, notes] = await Promise.all([
    client.conditionReport.findFirst({
      where: { id: reportId, organizationId },
      select: {
        leaseId: true,
        at: true,
        landlordOn: true,
        tenantOn: true,
        tenantBy: true,
        paperOn: true,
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
  // Somebody has added something in the meantime, or took it back.
  if (!report || !(side === 'TENANT' || signed ? report.tenantOn : report.landlordOn)) return;
  const { leaseId, at, lease, organization, tenantOn, tenantBy, paperOn } = report;
  // Whoever signed it on paper has nothing to confirm any more, and was told about that.
  if (signed !== Boolean(side === 'LANDLORD' && paperOn)) return;
  const both = Boolean(report.landlordOn && tenantOn);
  const today = now.toISOString().slice(0, 10);
  const what = signed ? `paper:${today}` : `${side}:${both ? 'both' : today}`;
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
        eventKey: `condition:${reportId}:${what}`,
        recipient,
        content: conditionMail({
          who,
          at: AT_NAME[at],
          amount: amountOf({ photos, notes }),
          both,
          paper: signed ? { names: tenantBy!, on: tenantOn! } : undefined,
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
