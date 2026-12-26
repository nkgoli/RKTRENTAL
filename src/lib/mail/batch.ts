import type { PrismaClient } from '@prisma/client';
import type { OpenChannel } from './channel';
import type { MailContent } from './layout';
import { neverLeft, sendMail, type MailKind } from './send';
import { ADDRESS_FAULTS, SERVER_FAULTS } from './status';

/** Emails that nobody pressed a button for. A round can hold many, and most of them have gone out before. */

export type DueMail = {
  kind: MailKind;
  /** What it is about. The same key goes to the same person once. */
  eventKey: string;
  recipient: string;
  replyTo?: string;
  content: () => MailContent;
};
export type MailRun = {
  /** Emails that were due and had not gone out yet. */
  considered: number;
  sent: number;
  /** What stopped it halfway. The rest would have failed as well, and is tried next time. */
  stopped?: string;
};

/** After so many failures in a row, it is the mail server and not the emails. */
const GIVE_UP = 3;

/** Sends those that have not gone out yet. Running it again, or twice at once, sends nothing twice. */
export async function sendDueMails(
  organizationId: string,
  channel: OpenChannel,
  mails: DueMail[],
  client: PrismaClient,
): Promise<MailRun> {
  if (!mails.length) return { considered: 0, sent: 0 };
  const rows = await client.emailDelivery.findMany({
    where: { organizationId, eventKey: { in: mails.map(({ eventKey }) => eventKey) } },
    select: { eventKey: true, recipient: true, status: true, errorCode: true, sentAt: true },
  });
  const earlier = new Map(rows.map((row) => [`${row.eventKey} ${row.recipient}`, row]));
  const before = ({ eventKey, recipient }: DueMail) => earlier.get(`${eventKey} ${recipient}`);
  const fresh = mails.filter((mail) => !before(mail));
  const again = mails
    .flatMap((mail) => {
      const row = before(mail);
      return channel.mode === 'live' &&
        row &&
        neverLeft(row) &&
        !ADDRESS_FAULTS.includes(row.errorCode ?? '')
        ? [{ ...mail, tried: row.sentAt.getTime() }]
        : [];
    })
    // Whichever has waited longest comes first, so that those which keep failing take turns.
    .sort((a, b) => a.tried - b.tried);

  const run: MailRun = { considered: fresh.length + again.length, sent: 0 };
  let failures = 0;
  // One that keeps failing comes last: it must not hold up the others.
  for (const { kind, eventKey, recipient, replyTo, content } of [...fresh, ...again]) {
    const row = await sendMail(
      { organizationId, eventKey, kind, recipient, replyTo, content: content() },
      { client, transport: channel.transport, again: true },
    );
    const code = row.errorCode ?? '';
    if (row.status === 'ACCEPTED' || row.status === 'RECORDED') {
      run.sent++;
      failures = 0;
    }
    // "SENDING" is somebody else's, who runs this at the same moment.
    else if (row.status !== 'SENDING' && !ADDRESS_FAULTS.includes(code)) {
      failures++;
      // One that may have arrived is never sent again, so no more than one is risked at a time.
      if (row.status === 'UNCERTAIN' || SERVER_FAULTS.includes(code) || failures === GIVE_UP) {
        run.stopped = code || row.status;
        break;
      }
    }
  }
  return run;
}
