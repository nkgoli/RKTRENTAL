import { AutomaticEmails } from '@/components/notifications/AutomaticEmails';
import { PageHeader } from '@/components/shell/PageHeader';
import { PAGE_SIZE, pageFrom, Pagination } from '@/components/ui';
import { requireManagerRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import { sessionChannel } from '@/lib/mail/channel';
import { countNotices, listNotices } from '@/lib/notifications/history';
import { NOTICE_KINDS } from '@/lib/notifications/kinds';
import { noticeSamples } from '@/lib/notifications/samples';
import { noticeSettings } from '@/lib/notifications/settings';
import { ReminderTabs } from '../ReminderTabs';

export const dynamic = 'force-dynamic';

/** The emails tenants get without anybody pressing a button, and what became of them. */
export default async function AutomaticEmailsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const session = await requireManagerRole();
  const { organizationId } = session;
  const [channel, on, total, { name, lateFeesFrom }, query] = await Promise.all([
    sessionChannel(session),
    noticeSettings(organizationId),
    countNotices(organizationId),
    db.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true, lateFeesFrom: true },
    }),
    searchParams,
  ]);
  const page = pageFrom(query.page, total);
  const sent = await listNotices(organizationId, {
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });
  return (
    <>
      <PageHeader
        title="Reminders"
        back={{ href: '/payments', label: 'Payments' }}
        actions={[{ label: 'Email and text setup', href: '/integrations#payment-reminders' }]}
      />
      <ReminderTabs current="automatic" />
      <AutomaticEmails
        on={NOTICE_KINDS.filter((kind) => on[kind])}
        samples={noticeSamples(name, lateFeesFrom !== null)}
        mode={channel.mode}
        problem={channel.mode === 'off' ? channel.reason : undefined}
        sent={sent}
      />
      <Pagination
        page={page}
        total={total}
        noun="emails"
        href={(to) => `/notifications/automatic?page=${to}`}
      />
    </>
  );
}
