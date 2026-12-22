import { addMonths, monthKey, monthStart } from '@/lib/ledger/core';
import { mailHtml, type MailContent } from '@/lib/mail/layout';
import { leaseEndMail, rentDueMail, rentLateMail, repairMail } from '@/lib/mail/messages';
import type { NoticeKind } from './kinds';

/** One example of each email, to look at before it is turned on. Its people and homes are made up. */
export function noticeSamples(from: string, now = new Date()): Record<NoticeKind, string> {
  const reader = {
    name: 'Alex Rivera',
    place: 'Maple Court · Unit 2A',
    origin: 'https://example.com',
    from,
  };
  const month = monthKey(now);
  const next = monthStart(addMonths(month, 1));
  const contents: Record<NoticeKind, MailContent> = {
    RENT_DUE: rentDueMail({ ...reader, due: next, amount: '$1,850', more: false }),
    RENT_LATE: rentLateMail({ ...reader, due: monthStart(month), amount: '$1,850', more: false }),
    REPAIR_UPDATE: repairMail({
      ...reader,
      requestId: 'example',
      title: 'Leaking tap',
      status: 'ASSIGNED',
      vendor: 'Bright Plumbing',
    }),
    LEASE_RENEWAL: leaseEndMail({
      ...reader,
      ends: new Date(next.getTime() - 86_400_000),
      continues: false,
    }),
  };
  return Object.fromEntries(
    Object.entries(contents).map(([kind, content]) => [kind, mailHtml(content)]),
  ) as Record<NoticeKind, string>;
}
