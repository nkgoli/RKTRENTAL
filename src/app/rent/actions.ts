'use server';

import { headers } from 'next/headers';
import { after } from 'next/server';
import { CredentialAttemptLimiter, requestIp } from '@/lib/auth/credentials';
import { applyMode, sendApplyLink } from '@/lib/listings/apply';
import {
  askingOf,
  askingProblems,
  isMachine,
  type Asking,
  type AskingProblems,
} from '@/lib/listings/ask';
import { ListingError } from '@/lib/listings/core';
import { tellQuestion } from '@/lib/listings/news';
import { openHome, type OpenHome } from '@/lib/listings/offered';
import { askQuestion } from '@/lib/listings/questions';
import { originOf } from '@/lib/mail/origin';

export type AskState = Asking & {
  attempt: number;
  problems?: AskingProblems;
  error?: string;
  sent?: boolean;
  /** Where a sandbox shows the email. */
  mail?: string;
};

/** A few homes at once are fine, a machine going through all of them isn't. */
const requests = new CredentialAttemptLimiter(10);

async function tooMany(email: string): Promise<boolean> {
  const ip = await requestIp();
  // Without a server in front of the app everybody seems to come from one place.
  const keys = [`email:${email}`, ...(ip === 'unknown' ? [] : [`ip:${ip}`])];
  const now = Date.now();
  if (requests.isLocked(keys, now)) return true;
  requests.recordFailure(keys, now);
  return false;
}

/** What both forms have in common: what is wrong, or the home it is about. */
async function received(
  about: 'question' | 'application',
  [landlord, home]: [string, string],
  { attempt }: AskState,
  form: FormData,
): Promise<{ state: AskState; found?: OpenHome }> {
  const asking = askingOf(form);
  const state = { ...asking, attempt: attempt + 1 };
  const problems = askingProblems(asking, about);
  if (problems) return { state: { ...state, problems } };
  if (isMachine(form)) return { state: { ...state, sent: true } };
  if (await tooMany(asking.email))
    return { state: { ...state, error: 'Too many requests. Try again in a few minutes.' } };
  const found = await openHome(String(landlord), String(home));
  return found?.home
    ? { state, found }
    : { state: { ...state, error: 'This home is no longer available.' } };
}

/** Somebody wants to know something about a home. */
export async function askAction(
  landlord: string,
  home: string,
  previous: AskState,
  form: FormData,
): Promise<AskState> {
  const { state, found } = await received('question', [landlord, home], previous, form);
  if (!found) return state;
  try {
    const id = await askQuestion(found.listing, state);
    if (id) {
      const origin = originOf(await headers());
      after(() => tellQuestion(id, { origin }));
    }
  } catch (error) {
    if (error instanceof ListingError) return { ...state, error: error.message };
    throw error;
  }
  return { ...state, sent: true };
}

/** Somebody wants to apply: the link goes to their inbox, and only the email says any more. */
export async function applyAction(
  landlord: string,
  home: string,
  previous: AskState,
  form: FormData,
): Promise<AskState> {
  const { state, found } = await received('application', [landlord, home], previous, form);
  if (!found) return state;
  const mode = await applyMode(found.listing.organizationId);
  if (mode === 'off') return { ...state, error: 'You can’t apply here right now.' };
  if (mode === 'sandbox') {
    const token = await sendApplyLink(found, state);
    return { ...state, sent: true, mail: token ? `/apply/${token}/email` : undefined };
  }
  after(async () => {
    try {
      await sendApplyLink(found, state);
    } catch {
      console.warn('A link to apply could not be sent');
    }
  });
  return { ...state, sent: true };
}
