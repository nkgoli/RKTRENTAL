import type { Company } from '@/lib/company/core';
import { addMonths, monthKey, monthStart } from '@/lib/ledger/core';
import { mailHtml, signedBy, type MailContent } from '@/lib/mail/layout';
import { leaseEndMail, rentDueMail, rentLateMail, repairMail } from '@/lib/mail/messages';
import type { NoticeKind } from './kinds';

const DAY = 86_400_000;

/** One example of each email, to look at before it is turned on. Its people and homes are made up. */
export function noticeSamples(
  company: Company,
  /** Late fees are added automatically, and the emails name them. */
  fees: boolean,
  now = new Date(),
): Record<NoticeKind, string> {
  const reader = {
    name: 'Alex Rivera',
    place: 'Maple Court · Unit 2A',
    origin: 'https://example.com',
    from: company.name,
  };
  const month = monthKey(now);
  const next = monthStart(addMonths(month, 1));
  const contents: Record<NoticeKind, MailContent> = {
    RENT_DUE: rentDueMail({
      ...reader,
      due: next,
      amount: '$1,850',
      more: false,
      fee: fees ? { amount: '$75', after: new Date(next.getTime() + 5 * DAY) } : undefined,
    }),
    RENT_LATE: rentLateMail({
      ...reader,
      due: monthStart(month),
      amount: fees ? '$1,925' : '$1,850',
      more: false,
      fee: fees ? '$75' : undefined,
    }),
    REPAIR_UPDATE: repairMail({
      ...reader,
      requestId: 'example',
      title: 'Leaking tap',
      status: 'ASSIGNED',
      vendor: 'Bright Plumbing',
    }),
    LEASE_RENEWAL: leaseEndMail({
      ...reader,
      ends: new Date(next.getTime() - DAY),
      continues: false,
    }),
  };
  return Object.fromEntries(
    Object.entries(contents).map(([kind, content]) => [
      kind,
      mailHtml(signedBy(content, company, '')),
    ]),
  ) as Record<NoticeKind, string>;
}
