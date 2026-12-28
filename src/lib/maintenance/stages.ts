import { startOfUtcDay, type Cents } from '@/lib/ledger/core';
import { parseDollars } from '@/lib/ledger/payment-input';
import { parseIsoDate, type FormLike } from '@/lib/tenants/validation';

/** A repair as a manager writes it down: what, how far it is, who does it, which day, how much. */

export const STAGES = ['URGENT', 'TODO', 'BOOKED', 'DONE'] as const;
export type RepairStage = (typeof STAGES)[number];

export type RepairInput = {
  title: string;
  stage: RepairStage;
  /** The day it was reported, somebody comes, or it was done. Not every booking has one yet. */
  day: Date | null;
  /** Who does it; nobody when it is null. Left out, whoever did it before. */
  vendor?: string | null;
  /** Who told them about it. */
  tenantId: string | null;
  costCents: Cents | null;
};
export type RepairField = 'title' | 'stage' | 'day' | 'vendor' | 'tenantId' | 'cost';
export type RepairProblems = Partial<Record<RepairField, string>>;

const DAY_MS = 86_400_000;

/** The stage an open repair is at. */
export function stageOfRepair(repair: {
  status: string;
  urgent: boolean;
  bookedFor: string | null;
}): RepairStage {
  if (repair.status !== 'NEW' || repair.bookedFor) return 'BOOKED';
  return repair.urgent ? 'URGENT' : 'TODO';
}

export function parseRepairInput(
  form: FormLike,
  now: Date,
): { ok: true; data: RepairInput } | { ok: false; problems: RepairProblems } {
  const text = (name: RepairField) => String(form.get(name) ?? '').trim();
  const problems: RepairProblems = {};
  const title = text('title');
  if (!title) problems.title = 'Say what is broken.';
  else if (title.length > 160) problems.title = 'Use up to 160 characters.';
  const stage = STAGES.find((name) => name === text('stage'));
  if (!stage) problems.stage = 'Choose how far it is.';
  // Only a repair that somebody comes for, or was here for, is asked who.
  const isAsked = (form.get('vendor') ?? null) !== null;
  const vendor = text('vendor').replace(/\s+/g, ' ');
  if (vendor.length > 80) problems.vendor = 'Use up to 80 characters.';
  const day = parseIsoDate(text('day'));
  const today = startOfUtcDay(now).getTime();
  if (!day || day.getUTCFullYear() < 2000) {
    // Somebody is on it, and says later when they come.
    if (text('day') || stage !== 'BOOKED' || !vendor) problems.day = 'Enter a date.';
  } else if (stage === 'BOOKED') {
    // The day before has not ended further west.
    if (day.getTime() < today - DAY_MS) problems.day = 'This date is in the past.';
    else if (day.getTime() > today + 366 * DAY_MS) problems.day = 'Check the year.';
  } else if (day.getTime() > today + DAY_MS) problems.day = 'This date is in the future.';
  const cost = stage === 'DONE' ? text('cost') : '';
  const costCents = cost ? parseDollars(cost) : null;
  if (cost && !costCents) problems.cost = 'Enter an amount, like 120.00.';
  if (!stage || Object.keys(problems).length) return { ok: false, problems };
  return {
    ok: true,
    data: {
      title,
      stage,
      day,
      ...(isAsked && { vendor: vendor || null }),
      tenantId: text('tenantId') || null,
      costCents,
    },
  };
}
