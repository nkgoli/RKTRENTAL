import { describe, expect, it } from 'vitest';
import { leaseConflicts, templateConflicts, type Conflict } from '@/lib/lease-create/conflicts';
import { CLAUSE_LIBRARY, genericContent } from '@/lib/lease-create/generic-lease';
import { PREVIEW_SWITCHES, sampleContext } from '@/lib/lease-create/preview';
import { optionalDisclosures, stateLease } from '@/lib/lease-create/state-leases';
import { insertItem } from '@/lib/lease-create/template-edits';
import { resolveTerms, type IncludeWhen, type TemplateContent } from '@/lib/lease-create/templates';
import { STATE_CODES } from '@/lib/lease-create/us-states';

const LEASES: [string, TemplateContent][] = [
  ['General', genericContent('General')],
  ...STATE_CODES.map((code): [string, TemplateContent] => [code, stateLease(code)]),
];
/** With every ready-made clause a manager could add. */
const withLibrary = (content: TemplateContent) =>
  CLAUSE_LIBRARY.reduce((next, item) => insertItem(next, item), content);
const read = (conflicts: Conflict[]) =>
  conflicts.map(
    ({ subject, sides }) =>
      `${subject}: ${sides.map((side) => `${side.title} (${side.says})`).join(', ')}`,
  );

/** Every kind of lease: each pick from the groups below, with all of the rest on or off. */
const SITUATIONS: IncludeWhen[][] = [
  ['FIXED_TERM', 'AUTO_RENEW'],
  ['FIXED_TERM', 'AUTO_RENEW', 'PRORATED_MOVE_OUT'],
  ['FIXED_TERM', 'NO_AUTO_RENEW'],
  ['FIXED_TERM', 'NO_AUTO_RENEW', 'PRORATED_END'],
  ['MONTH_TO_MONTH'],
  ['MONTH_TO_MONTH', 'PRORATED_MOVE_OUT'],
].flatMap((term) =>
  [['NO_PETS'], ['PETS_ALLOWED'], ['PETS_ALLOWED', 'PET_DEPOSIT']].flatMap((pets) =>
    ['MULTI_UNIT', 'SINGLE_FAMILY'].flatMap((home) =>
      [[], ['PRORATED'], ['RENT_STARTS_LATER']].flatMap((start) =>
        [
          [],
          PREVIEW_SWITCHES.filter(
            (one) => !/^(PRORATED|RENT_STARTS_LATER|PET_DEPOSIT)/.test(one),
          ),
        ].map((rest) => [...term, ...pets, home, ...start, ...rest] as IncludeWhen[]),
      ),
    ),
  ),
);

describe('ready-made leases never contradict themselves', () => {
  it.each(LEASES)('%s', (_, content) => {
    expect(read(templateConflicts(content))).toEqual([]);
    const full = withLibrary(content);
    expect(read(templateConflicts(full))).toEqual([]);
    for (const on of SITUATIONS) {
      const context = sampleContext(new Set(on));
      const terms = resolveTerms({ ...full, id: 'lease', version: 1 }, context);
      expect(read(leaseConflicts(terms, context, { values: full.values })), on.join(' ')).toEqual(
        [],
      );
    }
  });

  it.each(LEASES)('%s says when things are due and what its words mean once', (_, content) => {
    for (const on of SITUATIONS) {
      const context = sampleContext(new Set(on));
      const terms = resolveTerms({ ...withLibrary(content), id: 'lease', version: 1 }, context)
        .filter((term) => term.included);
      const lease = terms.map((term) => term.body).join('\n');
      // The first rent period starts when the lease does.
      const period = /(?:Rent for|no rent for) (\w+ \d+, \d{4}) through/.exec(lease);
      const start = /begins on (\w+ \d+, \d{4})/.exec(lease)![1];
      if (period) expect(period[1], on.join(' ')).toBe(start);
      else expect(start).toMatch(/ 1, /);
      // The last one ends with it. Where nobody knows yet when that is, there is a rule instead.
      const last = /end date, rent for \w+ \d+, \d{4} through (\w+ \d+, \d{4})/.exec(lease);
      expect(Boolean(last), on.join(' ')).toBe(on.includes('PRORATED_END'));
      if (last) expect(lease).toContain(`and ends on ${last[1]}.`);
      expect(lease.includes('If notice ends this lease partway'), on.join(' ')).toBe(
        on.includes('PRORATED_MOVE_OUT'),
      );
      // The ledger charges deposits and the move-in fee on the start date.
      for (const { title, body } of terms)
        if (['Security deposit', 'Pet deposit', 'Move-in fee'].includes(title))
          expect(body, title).toContain('by the start date');
      expect(lease.match(/The tenancy ends when/g)).toHaveLength(1);
      expect(lease.match(/they control in this order/g)).toHaveLength(1);
      expect(lease).not.toMatch(/\.\.|\bfor any other reason\b|\bthe deposit at\b/);
    }
  });

  it('California’s covered and exempt notices cannot both stay', () => {
    const [exempt] = optionalDisclosures('CA');
    const both = insertItem(stateLease('CA'), exempt);
    expect(templateConflicts(both).map(({ subject }) => subject)).toEqual(['Rent limits']);
  });
});
