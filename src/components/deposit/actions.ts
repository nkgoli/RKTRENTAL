'use server';

import { requireArea, requireRole } from '@/lib/auth/access';
import { personOf, type Person } from '@/lib/auth/person';
import {
  DepositError,
  parseAddress,
  parseDeduction,
  parseDue,
  parseNote,
  parseSending,
  type DeductionProblems,
  type SendingProblems,
} from '@/lib/deposits/core';
import { loadDeposit, type DepositView } from '@/lib/deposits/load';
import { emailStatement, tellStatement, type StatementMails } from '@/lib/deposits/news';
import { reopenStatement, sendStatement } from '@/lib/deposits/send';
import { changeDraft, GONE, removeDeduction, saveDeduction, sayWhere } from '@/lib/deposits/store';
import { parseAmount } from '@/lib/ledger/payment-input';
import { sessionChannel } from '@/lib/mail/channel';
import type { Answer } from '../look/act';

/** What somebody does with a deposit statement. Only where it goes is up to the tenants as well. */

type Refused<Problems> = { problems: Problems; message?: string };

const landlord = async () => {
  const session = await requireArea('MONEY');
  return { session, person: personOf(session, ['MONEY'])! };
};

async function saved(run: () => Promise<unknown>): Promise<Answer> {
  try {
    await run();
    return { saved: true };
  } catch (error) {
    if (error instanceof DepositError) return { message: error.message };
    throw error;
  }
}

export async function loadDepositAction(leaseId: string): Promise<DepositView | null> {
  const { session, person } = await landlord();
  const email = (await sessionChannel(session)).mode !== 'off';
  return loadDeposit(person, String(leaseId), { email });
}

export async function saveDeductionAction(
  leaseId: string,
  id: string | null,
  form: FormData,
): Promise<{ saved: true; id: string } | Refused<DeductionProblems>> {
  const { person } = await landlord();
  const entry = parseDeduction(form);
  if (!entry.ok) return { problems: entry.problems };
  try {
    const own = id === null ? null : String(id);
    return { saved: true, id: await saveDeduction(person, String(leaseId), own, entry.data) };
  } catch (error) {
    if (error instanceof DepositError) return { problems: {}, message: error.message };
    throw error;
  }
}

export async function removeDeductionAction(id: string): Promise<void> {
  const { person } = await landlord();
  await removeDeduction(person, String(id));
}

/** What is held, where the ledger knows of nothing, or the interest on it. Without an amount: none. */
export async function saveAmountAction(
  leaseId: string,
  which: 'held' | 'interest',
  amount: string,
): Promise<Answer> {
  const { person } = await landlord();
  const cents = String(amount).trim() ? parseAmount(String(amount)) : 0;
  if (cents === null) return { message: 'Enter an amount, like 1,850.00.' };
  return saved(() =>
    changeDraft(
      person,
      String(leaseId),
      which === 'held' ? { heldCents: cents } : { interestCents: cents },
    ),
  );
}

/** The landlord's own address, on the letter. */
export async function saveOwnAddressAction(leaseId: string, address: string): Promise<Answer> {
  const { person } = await landlord();
  return saved(async () =>
    changeDraft(person, String(leaseId), { replyTo: parseAddress(address) }),
  );
}

/** A few words of the landlord's own, in the letter and the email. */
export async function saveNoteAction(leaseId: string, note: string): Promise<Answer> {
  const { person } = await landlord();
  return saved(async () => changeDraft(person, String(leaseId), { note: parseNote(note) }));
}

/** By when it has to be back. Without a day, their lease and the law say it. */
export async function saveDueAction(leaseId: string, day: string): Promise<Answer> {
  const { person } = await landlord();
  return saved(async () => changeDraft(person, String(leaseId), { dueOn: parseDue(day) }));
}

/** Where the letter goes. Both sides can say that. */
export async function saveForwardingAction(leaseId: string, address: string): Promise<Answer> {
  const session = await requireRole('MANAGER', 'HELPER', 'TENANT');
  const person: Person | null = personOf(session, ['MONEY']);
  if (!person) return { message: GONE };
  return saved(async () => sayWhere(person, String(leaseId), parseAddress(address)));
}

/** `seen` stands for the statement they had before them: only that one is sent. */
export async function sendStatementAction(
  leaseId: string,
  seen: string,
  form: FormData,
): Promise<{ saved: true } | Refused<SendingProblems>> {
  const { session, person } = await landlord();
  const sending = parseSending(form, new Date());
  if (!sending.ok) return { problems: sending.problems };
  const { email, paid, sentOn } = sending.data;
  try {
    const said = { seen: String(seen), paid, sentOn };
    const { returnId } = await sendStatement(person, String(leaseId), said);
    try {
      const channel = email ? await sessionChannel(session) : null;
      if (channel && channel.mode !== 'off') await tellStatement(session, returnId, channel);
    } catch (error) {
      // It is sent all the same, and its page says who still has to get it.
      console.error('The emails about a deposit failed', error);
    }
    return { saved: true };
  } catch (error) {
    if (!(error instanceof DepositError)) throw error;
    const { field, message } = error;
    return field ? { problems: { [field]: message } } : { problems: {}, message };
  }
}

/** Emails a statement that was sent before to everybody who can get it that way. */
export async function emailStatementAction(
  leaseId: string,
): Promise<StatementMails | { message: string }> {
  const { session } = await landlord();
  try {
    return await emailStatement(session, String(leaseId), await sessionChannel(session));
  } catch (error) {
    if (error instanceof DepositError) return { message: error.message };
    throw error;
  }
}

export async function reopenStatementAction(leaseId: string): Promise<Answer> {
  const { person } = await landlord();
  return saved(() => reopenStatement(person, String(leaseId)));
}
