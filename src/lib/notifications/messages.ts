import { formatUsd } from '@/lib/ledger/core';
import { unitName } from '@/lib/properties/format';

const dateText = (date: Date) =>
  date.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });

/** What a manager's own payment reminder starts out as. The automatic emails are in `lib/mail`. */
export function overdueReminderMessage(input: {
  name: string;
  propertyName: string;
  unitNumber: string;
  amountCents: number;
  pendingCents: number;
  asOf: Date;
}) {
  return {
    subject: `Overdue payment reminder for ${input.propertyName}`,
    body: `Hello ${input.name},\n\n${formatUsd(input.amountCents)} remains overdue for ${input.propertyName}, ${unitName(input.unitNumber)} as of ${dateText(input.asOf)}. This is the shared lease balance, including assessed charges only. Pending payments: ${formatUsd(input.pendingCents)}. Please contact your property manager if you have already paid.\n\nRocketRental`,
  };
}
