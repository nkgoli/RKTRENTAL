import type { ApplicationStage } from '@/lib/applications/pipeline';
import type { Building, Home } from '@/lib/homes/types';
import type { Cents } from '@/lib/ledger/core';
import type { OpenListing } from '@/lib/listings/offered';
import type { Question } from '@/lib/listings/questions';

/** What a check found: nothing, or something somebody has to look at. */
export type Finding = 'clear' | 'review';

/** Somebody who wants to live in a home, as they are compared with the others. */
export type Applicant = {
  id: string;
  name: string;
  /** People who apply together have the same one. */
  group: string | null;
  stage: Exclude<ApplicationStage, 'declined' | 'withdrawn'>;
  /** The app can order their report from its screening provider. */
  screens: boolean;
  /** A month. */
  incomeCents: Cents | null;
  credit: number | null;
  background: Finding | null;
  evictions: Finding | null;
  /** The day they want to move in. */
  movesIn: string | null;
  applied: string;
  /** The day they were chosen, for whoever is now. */
  chosen: string | null;
};

/** Somebody who was asked to apply and hasn't yet. */
export type Invited = {
  id: string;
  name: string;
  /** They asked for the link themselves, on the page of the home. */
  asked: boolean;
  state: 'sent' | 'unsent' | 'failed' | 'unknown' | 'expired';
  /** The day of its last email. */
  sent: string | null;
};

/** The lease that comes next, from its draft to the last signature. */
export type Paper = {
  id: string;
  who: string;
  rentCents: Cents;
  from: string;
  to: string | null;
  state: 'draft' | 'unsent' | 'sent' | 'declined' | 'signed';
  signed: number;
  of: number;
};

/** A home to find new tenants for, or a lease to renew. */
export type Opening = {
  group: 'fill' | 'renew';
  home: Home;
  building: Pick<Building, 'id' | 'name'>;
  /** What the next tenants are asked for, a month. */
  askCents: Cents;
  /** The first day without the tenants before; null where there were none. */
  free: string | null;
  /** The lease before the one to come. */
  before: string | null;
  applicants: Applicant[];
  invited: Invited[];
  paper: Paper | null;
  /** What everybody can see of it. */
  listing: OpenListing | null;
  questions: Question[];
};

/** What every applicant is measured by. Null: not at all. */
export type Rules = { incomeTimes: number | null; credit: number | null };

export type Leasing = {
  /** "2026-12-24" */
  today: string;
  rules: Rules;
  /** Why nobody can be invited; empty when they can. */
  noInvites: string;
  /** The page with all homes that are offered, once there was one. */
  page: string | null;
  /** There are homes at all. */
  any: boolean;
  openings: Opening[];
};

/** The market around a home. */
export type Market = {
  count: number;
  lowCents: Cents;
  highCents: Cents;
  /** Made up, for trying things out. */
  sample: boolean;
};
