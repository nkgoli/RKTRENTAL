import { formatUsd } from '@/lib/ledger/core';

/** What a manager's own payment reminder starts out as. The automatic emails are in `lib/mail`. */
export const overdueReminderMessage = ({
  name,
  home,
  amountCents,
  pendingCents,
  from,
}: {
  name: string;
  home: string;
  amountCents: number;
  /** Money that has been sent and isn't there yet. */
  pendingCents: number;
  /** The landlord. */
  from: string;
}) => ({
  subject: `Payment reminder for ${home}`,
  body: [
    `Hello ${name},`,
    [
      `${formatUsd(amountCents)} is overdue for ${home}.`,
      pendingCents > 0 && `A payment of ${formatUsd(pendingCents)} is on its way.`,
    ]
      .filter(Boolean)
      .join(' '),
    'If you have already paid, please let us know.',
    from,
  ].join('\n\n'),
});
