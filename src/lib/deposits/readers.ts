import type { Prisma } from '@prisma/client';
import type { MailStatus } from '@/lib/mail/status';
import { mailProblem } from '@/lib/mail/status';
import {
  noticeRecipients,
  type NoticeRecipient,
  type NoticeTenant,
} from '@/lib/notifications/notices';

/** Who gets a deposit statement by email, and who has to get it on paper. */

export const statementTenants = {
  select: {
    tenant: {
      select: {
        name: true,
        email: true,
        emailRemindersEnabled: true,
        user: { select: { email: true, emailNotificationsEnabled: true, passwordHash: true } },
      },
    },
  },
  orderBy: [{ isPrimary: 'desc' }, { tenant: { name: 'asc' } }],
} as const satisfies Prisma.Lease$tenantsArgs;

const addressOf = ({ email, user }: NoticeTenant) =>
  (email || user?.email || '').trim().toLowerCase();

export function readersOf(tenants: readonly NoticeTenant[]): {
  byEmail: NoticeRecipient[];
  onPaper: string[];
} {
  const byEmail = noticeRecipients(tenants);
  return { byEmail, onPaper: without(tenants, new Set(byEmail.map(({ email }) => email))) };
}

const without = (tenants: readonly NoticeTenant[], reached: ReadonlySet<string>) =>
  tenants.flatMap((tenant) => (reached.has(addressOf(tenant)) ? [] : tenant.name));

/** What the emails about one statement are remembered by. One that is sent again is another one. */
export const statementKey = (returnId: string, sentAt: Date) =>
  `deposit:${returnId}:${sentAt.getTime()}`;

export type Reached = {
  byEmail: { name: string; problem: string | null }[];
  /** Whom no email reaches, or none has reached. */
  onPaper: string[];
};

/** Whom the emails about a statement went to, and what went wrong with them. */
export function reachedBy(
  tenants: readonly NoticeTenant[],
  mails: readonly { recipient: string; mail: MailStatus }[],
): Reached {
  const sent = mails.map(({ recipient, mail }) => {
    const name = tenants.find((tenant) => addressOf(tenant) === recipient)?.name ?? recipient;
    return { recipient, name, problem: mailProblem(mail, name) };
  });
  const reached = sent.flatMap(({ recipient, problem }) => (problem ? [] : recipient));
  return {
    byEmail: sent.map(({ name, problem }) => ({ name, problem })),
    onPaper: without(tenants, new Set(reached)),
  };
}
