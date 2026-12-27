import { comingDay, shortDay } from '@/lib/homes/look';
import type { MailStatus } from '@/lib/mail/status';
import { MAX_FILE_BYTES } from '@/lib/storage/types';

/**
 * House rules: what a landlord asks of tenants besides what they signed. Tenants are told of them and
 * sign nothing. Everything here is safe in the browser.
 */

export const TITLE_LENGTH = 120;
export const RULE_LENGTH = 10_000;
export const MOST_FILES = 5;
/** Of all the files that are added to one at once. */
const MOST_BYTES = 50 * 1024 * 1024;
export const FILE_ENDINGS = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png'];

/** Some states ask for so much notice of a new rule. */
export const NOTICE_DAYS = 30;

/** Where a rule counts: in one building, for one lease and those that renew it, or everywhere. */
export type Where = { propertyId: string | null; leaseId: string | null };
export const EVERYWHERE = 'all';
/** The same in one word, for a form. */
export const placeOf = ({ propertyId, leaseId }: Where): string =>
  leaseId ? leasePlace(leaseId) : propertyId ? buildingPlace(propertyId) : EVERYWHERE;
export const buildingPlace = (propertyId: string) => `building:${propertyId}`;
export const leasePlace = (leaseId: string) => `lease:${leaseId}`;
export function whereOf(place: string): Where | null {
  if (place === EVERYWHERE) return { propertyId: null, leaseId: null };
  const [, kind, id] = /^(building|lease):([\w-]{1,64})$/.exec(place) ?? [];
  if (!kind) return null;
  return kind === 'lease' ? { propertyId: null, leaseId: id } : { propertyId: id, leaseId: null };
}

/** What it is called on a page that shows all of it. */
export const ruleAnchor = (id: string) => `rule-${id}`;
/** Where a tenant reads it. Their lease is only named where they have several. */
export const rulePath = (id: string, leaseId?: string) =>
  `/lease${leaseId ? `?lease=${leaseId}` : ''}#${ruleAnchor(id)}`;

/** Whether it counts already: "From Jan 26", "Since Nov 1". */
export const sinceText = (startsOn: string, today: string) =>
  startsOn > today ? `From ${comingDay(startsOn, today)}` : `Since ${shortDay(startsOn, today)}`;

/** Why these files can't go with a rule, as far as that can be told without reading them. */
export function filesProblem(files: readonly { name: string; size: number }[]): string | null {
  if (files.length > MOST_FILES) return `A rule can have up to ${MOST_FILES} files.`;
  // A phone turns its photos into another kind by itself, but not when they are dragged in.
  const known = [...FILE_ENDINGS, '.heic', '.heif'];
  if (!files.every(({ name }) => known.some((end) => name.toLowerCase().endsWith(end))))
    return 'Choose a PDF, a Word file or a photo.';
  const large = files.find(({ size }) => size > MAX_FILE_BYTES);
  if (large) return `${large.name} is larger than 25 MB.`;
  return files.reduce((sum, { size }) => sum + size, 0) > MOST_BYTES
    ? 'Together, the files can have up to 50 MB.'
    : null;
}

export type RuleFile = { id: string; name: string; mimeType: string; sizeBytes: number };
/** What a tenant reads. */
export type RuleText = {
  id: string;
  title: string;
  text: string;
  /** Its first day: "2027-01-26". */
  startsOn: string;
  files: RuleFile[];
};
/** What became of telling tenants what it says now. */
export type Told = {
  /** `soon`: the emails are about to leave. `none`: no email was sent. Null: there is nobody to tell. */
  mail: MailStatus | 'soon' | 'none' | null;
  /** Whom no email reaches, or none has reached: "Kim Lee and 4 others". */
  missed: string;
  /** An email would reach somebody who hasn't got one. */
  again: boolean;
  /** Some version of it was told, so its end can be told as well. */
  ever: boolean;
};
export type Rule = RuleText & { place: string; told: Told };

/** News for somebody who hasn't signed since, until it counts and for some days after it was said. */
export type RuleNews = Pick<RuleText, 'id' | 'title' | 'startsOn'> & { changed: boolean };

/** By the name of the field. */
export type RuleProblems = Partial<
  Record<'title' | 'text' | 'files' | 'place' | 'startsOn', string>
>;

/** Where rules can be made for: every building, and in it the homes that somebody rents. */
export type RulePlaces = {
  id: string;
  name: string;
  homes: { leaseId: string; name: string; people: string }[];
}[];
/** Rules that count in the same place. */
export type RuleGroup = { place: string; name: string; people: string; rules: Rule[] };
export type RemovedRule = Pick<RuleText, 'id' | 'title'> & {
  /** "Maple Court" */
  name: string;
  removedAt: string;
};
export type RulePage = {
  groups: RuleGroup[];
  places: RulePlaces;
  /** The latest first. */
  removed: RemovedRule[];
  /** Emails can go out. */
  email: boolean;
  /** Where the server is. */
  today: string;
};
/** The rules of one lease, whichever place they count in. */
export type LeaseRules = Pick<RulePage, 'places' | 'email' | 'today'> & { rules: Rule[] };
