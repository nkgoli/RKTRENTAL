'use server';

import type { OfferAnswer } from '@prisma/client';
import { correctInvite, invitePerson, InviteError, withdrawInvite } from '@/lib/leasing/invite';
import { requireArea } from '@/lib/auth/access';
import type { Company } from '@/lib/company/core';
import { loadCompany } from '@/lib/company/load';
import {
  addApplication,
  changeApplication,
  reopenApplication,
  withdrawApplication,
} from '@/lib/applications/change';
import { ApplicationError } from '@/lib/applications/error';
import { parseApplication, type ApplicationField } from '@/lib/applications/fields';
import { homesToLet, type HomesToLet } from '@/lib/applications/homes';
import { PromotionError } from '@/lib/applications/promotion';
import {
  deleteApplication,
  loadApplicationRemoval,
  type ApplicationRemoval,
} from '@/lib/applications/removal';
import {
  chooseApplicant,
  leaseForChosen,
  saveRules,
  type SamePerson,
} from '@/lib/leasing/applicants';
import type { Offer } from '@/lib/homes/types';
import { loadLeasing } from '@/lib/leasing/load';
import { loadMarket } from '@/lib/leasing/market';
import {
  answerOffer,
  OfferError,
  remindOffer,
  sendOffer,
  withdrawOffer,
  type OfferMails,
} from '@/lib/leasing/offers';
import type { Leasing, Market } from '@/lib/leasing/types';
import { parseMoney } from '@/lib/leases/core';
import { ListingError, parseListing, type ListingField } from '@/lib/listings/core';
import { markAnswered, removeQuestion } from '@/lib/listings/questions';
import { closeListing, listingDraft, saveListing, type ListingDraft } from '@/lib/listings/store';
import { sessionChannel } from '@/lib/mail/channel';
import { decline, declining, sendLetter, type Declining } from '@/lib/screening/decline';
import type { DeclineField } from '@/lib/screening/letter';
import { orderReport, recordReport, removeReport, ScreeningError } from '@/lib/screening/review';

/** What was wrong, by the field it is about, or in a sentence. */
export type Refused<Field extends string = never> = {
  problems: Partial<Record<Field, string>>;
  message?: string;
};

const text = (data: FormData, name: string) => {
  const value = data.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

/** Says what a manager can do something about; anything else is a fault. */
function refused<Field extends string>(error: unknown): Refused<Field> {
  if (
    error instanceof ScreeningError ||
    error instanceof ApplicationError ||
    error instanceof OfferError ||
    error instanceof InviteError ||
    error instanceof ListingError ||
    error instanceof PromotionError
  ) {
    const field = 'field' in error ? (error.field as Field | undefined) : undefined;
    return field
      ? { problems: { [field]: error.message } as Refused<Field>['problems'] }
      : { problems: {}, message: error.message };
  }
  throw error;
}

/** How far everything is now. The home that is open is always among them. */
export async function loadLeasingAction(open: string): Promise<Leasing> {
  return loadLeasing(await requireArea('LEASING'), new Date(), { asked: String(open) });
}

export async function loadMarketAction(unitId: string): Promise<Market | null> {
  const { organizationId } = await requireArea('LEASING');
  return loadMarket(organizationId, String(unitId));
}

/** The homes an application can be for. Its own is among them even once that is archived. */
export async function homesToLetAction(home?: string): Promise<HomesToLet> {
  const { organizationId } = await requireArea('LEASING');
  return homesToLet(organizationId, { kept: home === undefined ? undefined : String(home) });
}

/** Enters an application that came on paper or by phone, or puts one right. */
export async function saveApplicationAction(
  id: string | null,
  data: FormData,
): Promise<{ saved: true; id: string } | Refused<ApplicationField>> {
  const { organizationId, zone } = await requireArea('LEASING');
  const facts = parseApplication(data, new Date(), zone);
  if (!facts.ok) return { problems: facts.problems };
  try {
    if (id === null) return { saved: true, ...(await addApplication(organizationId, facts.data)) };
    await changeApplication(organizationId, String(id), facts.data, { zone });
    return { saved: true, id: String(id) };
  } catch (error) {
    return refused(error);
  }
}

/** Writes down that somebody doesn't want the home any more. */
export async function withdrawAction(applicationId: string): Promise<{ saved: true } | Refused> {
  const session = await requireArea('LEASING');
  try {
    await withdrawApplication(session, String(applicationId));
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

/** Takes back that somebody was declined, or didn't want the home. */
export async function reopenAction(applicationId: string): Promise<{ saved: true } | Refused> {
  const { organizationId } = await requireArea('LEASING');
  try {
    await reopenApplication(organizationId, String(applicationId));
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

/** What goes with an application, or why it is kept. */
export async function loadApplicationRemovalAction(id: string): Promise<ApplicationRemoval | null> {
  const { organizationId } = await requireArea('LEASING');
  return loadApplicationRemoval(organizationId, String(id));
}

export async function deleteApplicationAction(
  id: string,
  named: string[],
): Promise<{ deleted: true } | { removal: ApplicationRemoval } | null> {
  const { organizationId } = await requireArea('LEASING');
  return deleteApplication(
    organizationId,
    String(id),
    Array.isArray(named) ? named.map(String) : [],
  );
}

export async function chooseAction(
  applicationId: string,
  chosen: boolean,
): Promise<{ saved: true } | Refused> {
  const session = await requireArea('LEASING');
  try {
    await chooseApplicant(session, String(applicationId), chosen === true);
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

/** Orders a report from the screening provider. */
export async function screenAction(applicationId: string): Promise<{ saved: true } | Refused> {
  const { organizationId } = await requireArea('LEASING');
  try {
    await orderReport(organizationId, String(applicationId));
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

export type ReportField = 'income' | 'credit' | 'agreed' | 'madeOn';

/** Writes down a report that was made outside the app. */
export async function saveReportAction(
  applicationId: string,
  data: FormData,
): Promise<{ saved: true } | Refused<ReportField>> {
  const session = await requireArea('LEASING');
  const income = text(data, 'income');
  const credit = text(data, 'credit');
  const monthly = income ? parseMoney(income) : null;
  if (income && !monthly) return { problems: { income: 'Enter an amount, for example 5200.' } };
  const finding = (name: string) => {
    const value = text(data, name);
    return value === 'clear' || value === 'review' ? value : null;
  };
  try {
    await recordReport(session, String(applicationId), {
      income: monthly,
      credit: credit ? Number(credit) : null,
      background: finding('background'),
      evictions: finding('evictions'),
      agreed: data.has('agreed'),
      madeOn: data.has('madeOn') ? text(data, 'madeOn') : undefined,
    });
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

/** Takes away what was written down of a report from outside the app. */
export async function removeReportAction(
  applicationId: string,
): Promise<{ saved: true } | Refused> {
  const { organizationId } = await requireArea('LEASING');
  try {
    await removeReport(organizationId, String(applicationId));
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

/** Applicants about to be declined, whom their letters come from, and why those can't be emailed. */
export type DeclineForm = { people: Declining[]; sender: Company; noMail: string };

const idsOf = (ids: unknown) => (Array.isArray(ids) ? ids.map(String).slice(0, 200) : []);

/** What a letter to each of these applicants would say now. */
export async function declineFormAction(ids: string[]): Promise<DeclineForm | Refused> {
  const session = await requireArea('LEASING');
  try {
    const people = await declining(session.organizationId, idsOf(ids), { zone: session.zone });
    const sender = await loadCompany(session.organizationId);
    const channel = await sessionChannel(session);
    return { people, sender, noMail: channel.mode === 'off' ? channel.reason : '' };
  } catch (error) {
    return refused(error);
  }
}

type Mailed = { saved: true; mails: OfferMails };

export async function declineAction(
  ids: string[],
  data: FormData,
): Promise<Mailed | Refused<DeclineField>> {
  const session = await requireArea('LEASING');
  try {
    const done = await decline(session, idsOf(ids), data, await sessionChannel(session));
    return 'problems' in done ? done : { saved: true, ...done };
  } catch (error) {
    return refused(error);
  }
}

/** Emails somebody who was declined the letter they haven't got yet. */
export async function sendLetterAction(applicationId: string): Promise<Mailed | Refused> {
  const session = await requireArea('LEASING');
  try {
    const mails = await sendLetter(session, String(applicationId), await sessionChannel(session));
    return { saved: true, mails };
  } catch (error) {
    return refused(error);
  }
}

export type RuleField = 'income' | 'credit';

export async function saveRulesAction(
  data: FormData,
): Promise<{ saved: true } | Refused<RuleField>> {
  const { organizationId } = await requireArea('LEASING');
  const number = (name: string) => {
    const value = text(data, name);
    return value ? Number(value) : null;
  };
  try {
    await saveRules(organizationId, { incomeTimes: number('income'), credit: number('credit') });
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

export type InviteField = 'name' | 'email';

/** Asks somebody to apply for a home. */
export async function inviteAction(
  unitId: string,
  requestKey: string,
  data: FormData,
): Promise<{ saved: true; mail: 'sent' | 'test' | 'none'; id: string } | Refused<InviteField>> {
  const session = await requireArea('LEASING');
  try {
    const invited = await invitePerson(session, {
      unitId: String(unitId),
      requestKey: String(requestKey),
      name: text(data, 'name'),
      email: text(data, 'email'),
    });
    return { saved: true, ...invited };
  } catch (error) {
    return refused(error);
  }
}

export type InvitationField = InviteField | 'home';

/** Puts right who was asked to apply, or for which home, as long as they haven't. */
export async function saveInvitationAction(
  id: string,
  data: FormData,
): Promise<{ saved: true; renewed: boolean } | Refused<InvitationField>> {
  const session = await requireArea('LEASING');
  const person = {
    ...{ name: text(data, 'name'), email: text(data, 'email') },
    unitId: text(data, 'home'),
  };
  try {
    return { saved: true, renewed: await correctInvite(session, String(id), person) };
  } catch (error) {
    return refused(error);
  }
}

/** Takes it back that somebody was asked to apply. */
export async function withdrawInvitationAction(id: string): Promise<{ saved: true } | Refused> {
  const session = await requireArea('LEASING');
  try {
    await withdrawInvite(session, String(id));
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

/** Where the lease for whoever was chosen is written, or who has to be told apart first. */
export async function writeLeaseAction(
  unitId: string,
  known: Record<string, string>,
): Promise<{ href: string } | { ask: SamePerson } | Refused> {
  const session = await requireArea('LEASING');
  try {
    return await leaseForChosen(
      session,
      String(unitId),
      Object.fromEntries(Object.entries(known ?? {}).map(([id, tenant]) => [id, String(tenant)])),
    );
  } catch (error) {
    return refused(error);
  }
}

export type OfferField = 'rent' | 'until';

export async function sendOfferAction(
  leaseId: string,
  data: FormData,
): Promise<Mailed | Refused<OfferField>> {
  const session = await requireArea('LEASING');
  const terms = {
    ...{ rent: text(data, 'rent'), until: text(data, 'until') },
    email: text(data, 'email') === 'on',
  };
  try {
    const mails = await sendOffer(session, String(leaseId), terms, await sessionChannel(session));
    return { saved: true, mails };
  } catch (error) {
    return refused(error);
  }
}

export async function remindOfferAction(offerId: string): Promise<Mailed | Refused> {
  const session = await requireArea('LEASING');
  try {
    return {
      saved: true,
      mails: await remindOffer(session, String(offerId), await sessionChannel(session)),
    };
  } catch (error) {
    return refused(error);
  }
}

const answerOf = (answer: Offer['answer']): OfferAnswer | null =>
  answer === 'agreed' ? 'AGREED' : answer === 'declined' ? 'DECLINED' : null;

/** What the tenants told the manager, or that they haven't answered after all. */
export async function answerOfferAction(
  offerId: string,
  answer: Offer['answer'],
  /** What the manager saw as their answer until now. */
  seen: Offer['answer'],
): Promise<{ saved: true } | Refused> {
  const session = await requireArea('LEASING');
  try {
    await answerOffer(session, String(offerId), answerOf(answer), { seen: answerOf(seen) });
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

/** Takes an offer back. */
export async function withdrawOfferAction(
  offerId: string,
  seen: Offer['answer'],
  data: FormData,
): Promise<Mailed | Refused> {
  const session = await requireArea('LEASING');
  const how = { seen: answerOf(seen), email: text(data, 'email') === 'on' };
  try {
    const mails = await withdrawOffer(session, String(offerId), how, await sessionChannel(session));
    return { saved: true, mails };
  } catch (error) {
    return refused(error);
  }
}

/** What the form of a home's listing starts with. */
export async function loadListingAction(unitId: string): Promise<ListingDraft | null> {
  const { organizationId } = await requireArea('LEASING');
  return listingDraft(organizationId, String(unitId));
}

/** Opens the page of a home to everybody, or changes what it says. */
export async function saveListingAction(
  unitId: string,
  data: FormData,
): Promise<{ saved: true; href: string } | Refused<ListingField>> {
  const session = await requireArea('LEASING');
  const listing = parseListing(data);
  if (!listing.ok) return { problems: listing.problems };
  try {
    return { saved: true, ...(await saveListing(session, String(unitId), listing.data)) };
  } catch (error) {
    return refused(error);
  }
}

export async function closeListingAction(unitId: string): Promise<{ saved: true }> {
  const { organizationId } = await requireArea('LEASING');
  await closeListing(organizationId, String(unitId));
  return { saved: true };
}

export async function answerQuestionAction(
  id: string,
  answered: boolean,
): Promise<{ saved: true } | Refused> {
  const { organizationId } = await requireArea('LEASING');
  try {
    await markAnswered(organizationId, String(id), answered === true);
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

export async function removeQuestionAction(id: string): Promise<{ saved: true }> {
  const { organizationId } = await requireArea('LEASING');
  await removeQuestion(organizationId, String(id));
  return { saved: true };
}
