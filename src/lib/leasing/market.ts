import { parseFilters, suggestRent } from '@/lib/comps/core';
import { compsSettings, fetchComps, subjectFacts } from '@/lib/comps/service';
import { db } from '@/lib/db/client';
import type { Market } from './types';

/** What homes like this one rent for around it. Null where nobody can say. */
export async function loadMarket(organizationId: string, unitId: string): Promise<Market | null> {
  const [unit, settings] = await Promise.all([
    db.unit.findFirst({
      where: { id: unitId, organizationId },
      include: { property: true },
    }),
    compsSettings(organizationId),
  ]);
  if (!unit) return null;
  const subject = subjectFacts(unit, settings.radiusMiles);
  try {
    const { rows, providerName } = await fetchComps(
      organizationId,
      unitId,
      subject,
      parseFilters({}, subject),
    );
    const suggestion = suggestRent(rows, unit.squareFeet);
    // A single price is no range.
    if (!suggestion || suggestion.rangeLow === suggestion.rangeHigh) return null;
    return {
      count: rows.length,
      lowCents: suggestion.rangeLow * 100,
      highCents: suggestion.rangeHigh * 100,
      sample: providerName === 'mock',
    };
  } catch {
    // There is no provider, or it doesn't answer.
    return null;
  }
}
