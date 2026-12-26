'use server';

import { invitePerson, InviteError } from '@/lib/leasing/invite';
import { requireManagerRole, requireManagerWriteRole } from '@/lib/auth/access';
import { PromotionError } from '@/lib/applications/promotion';
import {
  chooseApplicant,
  leaseForChosen,
  saveRules,
  type SamePerson,
} from '@/lib/leasing/applicants';
import { loadLeasing } from '@/lib/leasing/load';
import { loadMarket } from '@/lib/leasing/market';
import {
  answerOffer,
  OfferError,
  remindOffer,
  sendOffer,
  type OfferMails,
} from '@/lib/leasing/offers';
import type { Leasing, Market } from '@/lib/leasing/types';
import { parseMoney } from '@/lib/leases/core';
import { ListingError, parseListing, type ListingField } from '@/lib/listings/core';
import { markAnswered, removeQuestion } from '@/lib/listings/questions';
import { closeListing, listingDraft, saveListing, type ListingDraft } from '@/lib/listings/store';
import { sessionChannel } from '@/lib/mail/channel';
import { orderReport, recordReport, ScreeningError } from '@/lib/screening/review';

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
  const { organizationId } = await requireManagerRole();
  return loadLeasing(organizationId, new Date(), { asked: String(open) });
}

export async function loadMarketAction(unitId: string): Promise<Market | null> {
  const { organizationId } = await requireManagerRole();
  return loadMarket(organizationId, String(unitId));
}

export async function chooseAction(
  applicationId: string,
  chosen: boolean,
): Promise<{ saved: true } | Refused> {
  const session = await requireManagerWriteRole();
  try {
    await chooseApplicant(session, String(applicationId), chosen === true);
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

/** Orders a report from the screening provider. */
export async function screenAction(applicationId: string): Promise<{ saved: true } | Refused> {
  const { organizationId } = await requireManagerWriteRole();
  try {
    await orderReport(organizationId, String(applicationId));
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

export type ReportField = 'income' | 'credit' | 'agreed';

/** Writes down a report that was made outside the app. */
export async function saveReportAction(
  applicationId: string,
  data: FormData,
): Promise<{ saved: true } | Refused<ReportField>> {
  const session = await requireManagerWriteRole();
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
    });
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

export type RuleField = 'income' | 'credit';

export async function saveRulesAction(
  data: FormData,
): Promise<{ saved: true } | Refused<RuleField>> {
  const { organizationId } = await requireManagerWriteRole();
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
  const session = await requireManagerWriteRole();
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

/** Where the lease for whoever was chosen is written, or who has to be told apart first. */
export async function writeLeaseAction(
  unitId: string,
  known: Record<string, string>,
): Promise<{ href: string } | { ask: SamePerson } | Refused> {
  const session = await requireManagerWriteRole();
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
type Offered = { saved: true; mails: OfferMails };

export async function sendOfferAction(
  leaseId: string,
  data: FormData,
): Promise<Offered | Refused<OfferField>> {
  const session = await requireManagerWriteRole();
  const terms = { rent: text(data, 'rent'), until: text(data, 'until') };
  try {
    const mails = await sendOffer(session, String(leaseId), terms, await sessionChannel(session));
    return { saved: true, mails };
  } catch (error) {
    return refused(error);
  }
}

export async function remindOfferAction(offerId: string): Promise<Offered | Refused> {
  const session = await requireManagerWriteRole();
  try {
    return {
      saved: true,
      mails: await remindOffer(session, String(offerId), await sessionChannel(session)),
    };
  } catch (error) {
    return refused(error);
  }
}

/** What the tenants told the manager. */
export async function answerOfferAction(
  offerId: string,
  answer: 'agreed' | 'declined',
): Promise<{ saved: true } | Refused> {
  const session = await requireManagerWriteRole();
  try {
    await answerOffer(session, String(offerId), answer === 'agreed' ? 'AGREED' : 'DECLINED');
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

/** What the form of a home's listing starts with. */
export async function loadListingAction(unitId: string): Promise<ListingDraft | null> {
  const { organizationId } = await requireManagerRole();
  return listingDraft(organizationId, String(unitId));
}

/** Opens the page of a home to everybody, or changes what it says. */
export async function saveListingAction(
  unitId: string,
  data: FormData,
): Promise<{ saved: true; href: string } | Refused<ListingField>> {
  const session = await requireManagerWriteRole();
  const listing = parseListing(data);
  if (!listing.ok) return { problems: listing.problems };
  try {
    return { saved: true, ...(await saveListing(session, String(unitId), listing.data)) };
  } catch (error) {
    return refused(error);
  }
}

export async function closeListingAction(unitId: string): Promise<{ saved: true }> {
  const { organizationId } = await requireManagerWriteRole();
  await closeListing(organizationId, String(unitId));
  return { saved: true };
}

export async function answerQuestionAction(
  id: string,
  answered: boolean,
): Promise<{ saved: true } | Refused> {
  const { organizationId } = await requireManagerWriteRole();
  try {
    await markAnswered(organizationId, String(id), answered === true);
    return { saved: true };
  } catch (error) {
    return refused(error);
  }
}

export async function removeQuestionAction(id: string): Promise<{ saved: true }> {
  const { organizationId } = await requireManagerWriteRole();
  await removeQuestion(organizationId, String(id));
  return { saved: true };
}
