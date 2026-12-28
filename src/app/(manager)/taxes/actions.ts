'use server';

import { requireArea } from '@/lib/auth/access';
import type { Taxes } from '@/lib/taxes/core';
import { saveBuilding, saveInterest } from '@/lib/taxes/entries';
import {
  parseBuilding,
  parseInterest,
  TaxError,
  type BuildingProblems,
  type InterestProblems,
} from '@/lib/taxes/input';
import { loadTaxes } from '@/lib/taxes/load';

type Answer<Problems> = { saved: true } | { problems: Problems; message?: string };

/** Everything as it stands now, after something was saved. */
export async function loadTaxesAction(): Promise<Taxes> {
  const { organizationId } = await requireArea('MONEY');
  return loadTaxes(organizationId);
}

/** What the lenders report for a year. */
export async function saveInterestAction(
  _: string | null,
  data: FormData,
): Promise<Answer<InterestProblems>> {
  const { organizationId } = await requireArea('MONEY');
  return answer(parseInterest(data, new Date().getUTCFullYear()), (input) =>
    saveInterest(organizationId, input),
  );
}

/** What a home is written off from. */
export async function saveBuildingAction(
  propertyId: string | null,
  data: FormData,
): Promise<Answer<BuildingProblems>> {
  const { organizationId } = await requireArea('MONEY');
  return answer(parseBuilding(data, new Date()), (input) =>
    saveBuilding(organizationId, String(propertyId), input),
  );
}

async function answer<Data, Problems>(
  parsed: { ok: true; data: Data } | { ok: false; problems: Problems },
  save: (data: Data) => Promise<void>,
): Promise<{ saved: true } | { problems: Problems; message?: string }> {
  if (!parsed.ok) return { problems: parsed.problems };
  try {
    await save(parsed.data);
    return { saved: true };
  } catch (error) {
    if (error instanceof TaxError) return { problems: {} as Problems, message: error.message };
    throw error;
  }
}
