import { listText } from '@/lib/lease-create/format';
import { ADDRESS_FAULTS, mailStatus } from '@/lib/mail/status';
import { noticeRecipients } from '@/lib/notifications/notices';
import type { Told } from './core';
import { isUntold, type Renter, type RuleRow } from './counts';

/** What the emails that went out say about who knows of a rule. */

/** What an email about a rule is remembered by: what it said then, or that it no longer counted. */
export const mailKey = (id: string, version: number, gone = false) =>
  `rule:${id}:${version}${gone ? ':off' : ''}`;
/** Of all the emails about it so far. */
export const mailKeys = ({ id, version }: Pick<RuleRow, 'id' | 'version'>): string[] =>
  Array.from({ length: version }, (_, before) => [
    mailKey(id, before + 1),
    mailKey(id, before + 1, true),
  ]).flat();

export type MailRow = {
  id: string;
  eventKey: string;
  recipient: string;
  status: string;
  errorCode: string | null;
  sentAt: Date;
};
export const mailRow = {
  id: true,
  eventKey: true,
  recipient: true,
  status: true,
  errorCode: true,
  sentAt: true,
} as const;

/** What somebody was last told. */
export type Heard = { version: number; gone: boolean; at: Date };
const heardKey = (ruleId: string, address: string) => `${ruleId} ${address}`;

/** By rule and address. An email that failed told nobody, nor did one that a sandbox kept. */
export function heardFrom(rows: readonly MailRow[], live: boolean) {
  const heard = new Map<string, Heard>();
  for (const { eventKey, recipient, status, sentAt } of rows) {
    if (status === 'FAILED' || (live && status === 'RECORDED')) continue;
    const [, id, version, off] = eventKey.split(':');
    const one = { version: Number(version), gone: off === 'off', at: sentAt };
    const before = heard.get(heardKey(id, recipient));
    if (
      !before ||
      one.version > before.version ||
      (one.version === before.version && one.gone && !before.gone)
    )
      heard.set(heardKey(id, recipient), one);
  }
  return (ruleId: string, address: string) => heard.get(heardKey(ruleId, address));
}

export const addressOf = ({ email, user }: Pick<Renter, 'email' | 'user'>) =>
  (email || user?.email || '').trim().toLowerCase();

/** By then the next hourly round has made up for whatever went wrong. */
const SOON_MS = 2 * 3_600_000;
/** More of them are counted. */
const NAMED = 3;

function namesOf(renters: readonly Renter[]): string {
  const names = [...new Set(renters.map(({ name }) => name))];
  if (names.length <= NAMED) return listText(names);
  return listText([...names.slice(0, NAMED - 1), `${names.length - NAMED + 1} others`]);
}

/** What became of telling everybody what a rule says now. */
export function toldOf(
  rule: Pick<RuleRow, 'version' | 'told' | 'noticedAt' | 'changedAt'>,
  /** Whoever it counts for. */
  renters: readonly Renter[],
  /** The emails that say what it says now. */
  rows: readonly MailRow[],
  now: Date,
): Told {
  const { version, told, noticedAt } = rule;
  const owed = renters.filter((one) => isUntold(one, rule));
  const ever = told > 0;
  if (told !== version || !noticedAt)
    return {
      mail: owed.length ? 'none' : null,
      missed: '',
      again: noticeRecipients(owed).length > 0,
      ever,
    };
  // One that failed before they were to be told again is about to be tried again.
  const tries = rows.filter(({ status, sentAt }) => status !== 'FAILED' || sentAt >= noticedAt);
  const reached = new Map(tries.map((row) => [row.recipient, mailStatus(row)]));
  const refused = rows
    .filter(({ errorCode }) => ADDRESS_FAULTS.includes(errorCode ?? ''))
    .map(({ recipient }) => recipient);
  const waiting =
    now.getTime() - noticedAt.getTime() < SOON_MS
      ? noticeRecipients(owed.filter(({ since }) => since <= noticedAt))
          .map(({ email }) => email)
          .filter((address) => !reached.has(address) && !refused.includes(address))
      : [];
  const missed = owed.filter((one) => {
    const address = addressOf(one);
    const mail = reached.get(address);
    return mail ? mail.state === 'failed' : !waiting.includes(address);
  });
  const mails = [...reached.values()].sort((a, b) => b.at.localeCompare(a.at));
  return {
    mail: waiting.length
      ? 'soon'
      : (mails.find(({ state }) => state === 'sent' || state === 'kept') ??
        mails[0] ??
        (owed.length ? 'none' : null)),
    missed: namesOf(missed),
    again: noticeRecipients(missed).some(({ email }) => !refused.includes(email)),
    ever,
  };
}
