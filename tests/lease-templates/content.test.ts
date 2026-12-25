import { describe, expect, it } from 'vitest';
import {
  fieldKey,
  fieldLabel,
  fieldsIn,
  isLeaseField,
  knownField,
  modernPartyNames,
  splitWording,
  usesOldPartyNames,
} from '@/lib/lease-create/fields';
import { statementsOf, templateConflicts } from '@/lib/lease-create/conflicts';
import { CLAUSE_LIBRARY, GENERIC_ITEMS, GENERIC_VALUES, genericContent } from '@/lib/lease-create/generic-lease';
import {
  applyState,
  limitProblems,
  sourceOf,
  stateDisclosures,
  stateLaw,
  stateLease,
} from '@/lib/lease-create/state-leases';
import { sampleContext, usualConditions } from '@/lib/lease-create/preview';
import {
  LIMITS,
  cleanContent,
  cleanFees,
  contentFields,
  contentFromLease,
  contentProblems,
  finishContent,
  sameContent,
  usualValues,
} from '@/lib/lease-create/template-content';
import {
  addReady,
  addUsual,
  changedItem,
  clauseSuggestions,
  duplicateItem,
  editRun,
  fieldFor,
  hasOldPartyNames,
  insertItem,
  moveItem,
  placeItem,
  readyIn,
  removeItem,
  setValue,
  updateItem,
  withModernPartyNames,
} from '@/lib/lease-create/template-edits';
import { resolveTerms, type TemplateContent, type TemplateSection } from '@/lib/lease-create/templates';
import { STATE_CODES, STATE_NAMES } from '@/lib/lease-create/us-states';

const lease = (...entries: [string, TemplateSection?][]): TemplateContent => ({
  ...genericContent('Test'),
  items: entries.map(([id, section = 'CLAUSE'], order) => ({
    id, section, title: id.toUpperCase(), body: `${id} wording`, order,
    required: false, includeWhen: 'ALWAYS',
  })),
});
const ids = (content: TemplateContent) => content.items.map((item) => item.id);
const extra = (id: string, section: TemplateSection = 'CLAUSE') => ({
  id, section, title: id, body: 'x', required: false, includeWhen: 'ALWAYS' as const,
});

describe('the general lease', () => {
  const wording = [...GENERIC_ITEMS, ...CLAUSE_LIBRARY];

  it('is ready to publish and speaks of Landlord and Tenant', () => {
    expect(contentProblems(genericContent('General lease'))).toEqual([]);
    for (const { title, body } of wording.filter((item) => item.id !== 'lead-paint'))
      expect(usesOldPartyNames(`${title} ${body}`), title).toBe(false);
  });

  it('uses only fields a lease fills in, or that the template has a value or a label for', () => {
    for (const { title, body } of GENERIC_ITEMS)
      for (const key of fieldsIn(body))
        expect(isLeaseField(key) || Boolean(GENERIC_VALUES[key]), `${title}: ${key}`).toBe(true);
    for (const { title, body } of GENERIC_ITEMS)
      for (const key of fieldsIn(body)) expect(knownField(key)?.legacy, `${title}: ${key}`).toBeFalsy();
  });

  it('has no leftover codes, doubled words or doubled spaces', () => {
    for (const { title, body } of wording) {
      const text = splitWording(body).map((part) => ('text' in part ? part.text : 'X')).join('');
      expect(text, title).not.toMatch(/[{}]|  |\b(\w+) \1\b/i);
      expect(body, title).toMatch(/[.”}]$/);
    }
  });
});

/** Facts about one home or one landlord, which a template cannot know. */
const ASKED = new Set([
  'deposit_institution',
  'deposit_account',
  'landlord_tax_id',
  'move_in_fee_purpose',
  'flood_zone_status',
  'flood_history',
  'mold_history',
  'sprinkler_status',
]);

describe('state leases', () => {
  it('exist for every state and DC, ready to publish, under the state’s own law', () => {
    expect(STATE_CODES).toHaveLength(51);
    for (const code of STATE_CODES) {
      const content = stateLease(code);
      expect(contentProblems(content), code).toEqual([]);
      expect(content.name).toBe(`${STATE_NAMES[code]} lease`);
      expect(content.items.find((item) => item.id === 'governing-law')?.body).toContain(`${STATE_NAMES[code]} law`);
      for (const key of contentFields(content))
        expect(
          isLeaseField(key) || Boolean(content.values[key]) || ASKED.has(key),
          `${code} ${key}`,
        ).toBe(true);
      for (const { title, body } of stateDisclosures(code)) {
        expect(usesOldPartyNames(`${title} ${body}`), `${code} ${title}`).toBe(false);
        for (const key of fieldsIn(body)) expect(knownField(key), `${code} ${key}`).toBeTruthy();
      }
    }
  });

  it('start inside the state’s own limits', () => {
    for (const code of STATE_CODES) {
      const { defaultFees } = stateLease(code);
      expect(
        limitProblems(code, {
          rent: 1500,
          deposit: 0,
          petDeposit: 0,
          lateFee: Number(defaultFees.lateFee),
          graceDays: defaultFees.graceDays,
        }),
        code,
      ).toEqual([]);
    }
  });

  it('know where a value or a notice comes from', () => {
    for (const code of STATE_CODES) {
      const law = stateLaw(code)!;
      for (const entry of [
        ...Object.values(law.rules).filter((rule) => rule.cite),
        ...(law.disclosures ?? []),
        ...(law.optional ?? []),
        ...[law.depositMonths, law.graceDays, law.lateFeeCap].flatMap((limit) => limit ?? []),
      ]) {
        expect(entry.cite, code).toMatch(/\d/);
        expect(entry.url, code).toMatch(/^https:\/\//);
      }
    }
    expect(sourceOf('template1.tx-repair-remedies')?.cite).toBe('Tex. Prop. Code § 92.056');
    expect(sourceOf('template1.rent')).toBeNull();
    expect(sourceOf('template1.in-kind')).toBeNull();
  });

  it('warn when a lease goes past a limit, with the amount to use', () => {
    const lease = { rent: 1200, deposit: 1800, petDeposit: 0, lateFee: 75, graceDays: 5 };
    expect(limitProblems('NY', lease).map(({ part, fix }) => [part, fix])).toEqual([
      ['deposit', '1200.00'],
      ['lateFee', '50.00'],
    ]);
    // Colorado allows the greater of $50 or 5%, and Maine wants 15 days.
    expect(limitProblems('CO', { ...lease, graceDays: 7 }).map(({ fix }) => fix)).toEqual(['60.00']);
    expect(limitProblems('ME', { ...lease, lateFee: 40 }).map(({ part, fix }) => [part, fix])).toEqual([
      ['graceDays', '15'],
    ]);
    // A pet deposit counts in New Jersey, and Alaska has no limit above $2,000 a month.
    expect(limitProblems('NJ', { ...lease, petDeposit: 300 })[0]).toMatchObject({ part: 'deposit', fix: '1500.00' });
    expect(limitProblems('AK', { ...lease, rent: 2500, deposit: 9000 })).toEqual([]);
    expect(limitProblems('TX', { ...lease, rent: 0 })).toEqual([]);
    expect(limitProblems(null, lease)).toEqual([]);
  });

  it('change with the state, and leave what a manager wrote alone', () => {
    const texas = stateLease('TX');
    const mine = setValue(texas, 'deposit_return_period', '14 days');
    const moved = applyState(mine, 'CA');
    expect(moved.state).toBe('CA');
    expect(moved.values.deposit_return_period).toBe('14 days');
    expect(moved.values.landlord_notice_period).not.toBe('');
    expect(moved.items.find((item) => item.id === 'governing-law')?.body).toContain('California law');
    // Back to no state is the general lease again, apart from the manager's own value.
    const general = applyState(applyState(texas, 'CA'), null);
    expect(general.values).toEqual(GENERIC_VALUES);
    expect(ids(general)).toEqual(GENERIC_ITEMS.map((item) => item.id));
    expect(applyState(texas, 'TX')).toBe(texas);
  });

  it('swap one state’s disclosures for the next, but keep one that was edited', () => {
    const withOwn = STATE_CODES.filter((code) => stateDisclosures(code).length > 0);
    for (const from of withOwn.slice(0, 3)) {
      const to = withOwn.find((code) => code !== from)!;
      const [first] = stateDisclosures(from);
      const start = stateLease(from);
      expect(applyState(start, to).items.some((item) => item.body === first.body)).toBe(false);
      const edited = updateItem(start, first.id, { body: `${first.body} Ask us.` });
      expect(applyState(edited, to).items.some((item) => item.body.endsWith('Ask us.'))).toBe(true);
    }
  });
});

describe('editing a template', () => {
  const start = lease(['a'], ['b'], ['r', 'RULE'], ['d', 'DISCLOSURE']);

  it('adds a clause after another, first, or last in its section', () => {
    expect(ids(insertItem(start, extra('n'), 'a'))).toEqual(['a', 'n', 'b', 'r', 'd']);
    expect(ids(insertItem(start, extra('n'), null))).toEqual(['n', 'a', 'b', 'r', 'd']);
    expect(ids(insertItem(start, extra('n')))).toEqual(['a', 'b', 'n', 'r', 'd']);
    expect(ids(insertItem(start, extra('n', 'DISCLOSURE')))).toEqual(['a', 'b', 'r', 'd', 'n']);
    const noRules = removeItem(start, 'r');
    expect(ids(insertItem(noRules, extra('n', 'RULE')))).toEqual(['a', 'b', 'n', 'd']);
    expect(insertItem(start, extra('n'), 'a').items.map((item) => item.order)).toEqual([0, 1, 2, 3, 4]);
  });

  it('moves only within a section', () => {
    expect(ids(moveItem(start, 'b', -1))).toEqual(['b', 'a', 'r', 'd']);
    expect(moveItem(start, 'a', -1)).toBe(start);
    expect(moveItem(start, 'b', 1)).toBe(start);
    expect(ids(placeItem(start, 'a', 9))).toEqual(['b', 'a', 'r', 'd']);
  });

  it('duplicates next to the original', () => {
    const copy = duplicateItem(start, 'a', 'a2');
    expect(ids(copy)).toEqual(['a', 'a2', 'b', 'r', 'd']);
    expect(copy.items[1]).toMatchObject({ title: 'A copy', body: 'a wording', required: false });
  });

  it('returns the same lease when nothing changed, so there is nothing to save or undo', () => {
    expect(updateItem(start, 'a', { title: 'A' })).toBe(start);
    expect(updateItem(start, 'missing', { title: 'A' })).toBe(start);
    expect(removeItem(start, 'missing')).toBe(start);
    expect(setValue(start, 'guest_max_days', GENERIC_VALUES.guest_max_days)).toBe(start);
  });

  it('names new fields without taking over one the lease fills in', () => {
    expect(fieldKey('Visitor’s pass (fee)')).toBe('visitors_pass_fee');
    expect(fieldKey('123 !!')).toBe('');
    const made = fieldFor(start, 'Visitor pass fee')!;
    expect(made.key).toBe('visitor_pass_fee');
    expect(fieldLabel(made.key, made.content.labels)).toBe('Visitor pass fee');
    // The same name again is the same field.
    expect(fieldFor(made.content, 'visitor pass FEE')?.key).toBe('visitor_pass_fee');
    // "Monthly rent" as a field of one's own cannot hijack the lease's.
    expect(fieldFor(start, 'monthly rent')?.key).toBe('monthly_rent_2');
    expect(fieldFor(start, '!!')).toBeNull();
  });

  it('groups typing and erasing for undo, and keeps fields, lines and pastes apart', () => {
    expect(editRun('Pay', 'Pay ')).toBe('type');
    expect(editRun('Pay', 'Pa')).toBe('erase');
    expect(editRun('Pay ', 'Pay {{monthly_rent}}')).toBeNull();
    expect(editRun('Pay {{monthly_rent}}', 'Pay ')).toBeNull();
    expect(editRun('Pay', 'Pay\n')).toBeNull();
    expect(editRun('Pay', 'Pay the whole rent')).toBeNull();
  });

  it('finds the clause an undo touched', () => {
    expect(changedItem(start, updateItem(start, 'b', { body: 'new' }))).toBe('b');
    expect(changedItem(start, removeItem(start, 'b'))).toBe('r');
    expect(changedItem(start, setValue(start, 'x', 'y'))).toBeNull();
  });

  it('offers clauses that are not in the lease yet', () => {
    const general = genericContent('General');
    const titles = clauseSuggestions(general, 'CLAUSE').map((item) => item.title);
    expect(titles).toContain('Early move-out fee');
    expect(titles).not.toContain('Rent');
    expect(clauseSuggestions(removeItem(general, 'rent'), 'CLAUSE').map((item) => item.title)).toContain('Rent');
    expect(clauseSuggestions(general, 'RULE').every((item) => item.section === 'RULE')).toBe(true);
  });

  it('puts a notice in the place of the one it rules out', () => {
    const covered = stateLease('CA');
    const at = covered.items.findIndex((item) => item.id === 'ca-rent-limits');
    const exempt = clauseSuggestions(covered, 'DISCLOSURE').find((item) => item.id === 'ca-exempt')!;
    const swapped = addReady(covered, { ...exempt, id: 'lease.ca-exempt' }, null);
    expect(swapped.items).toHaveLength(covered.items.length);
    expect(swapped.items[at].id).toBe('lease.ca-exempt');
    expect(templateConflicts(swapped)).toEqual([]);
    // And back again.
    const limits = clauseSuggestions(swapped, 'DISCLOSURE').find((item) => item.id === 'ca-rent-limits')!;
    expect(addReady(swapped, limits).items.map((item) => item.id)).toEqual(covered.items.map((item) => item.id));
  });

  it('puts a clause of the general lease where the general lease has it', () => {
    const general = genericContent('General');
    for (const slug of ['parking', 'insurance', 'utilities-landlord', 'quiet-hours', 'rent']) {
      const without = removeItem(general, slug);
      expect(ids(addUsual(without, slug, slug)), slug).toEqual(ids(general));
    }
    // Among other clauses it goes after the nearest one it follows there, or first.
    const short = lease(['subletting'], ['own'], ['no-smoking', 'RULE']);
    expect(ids(addUsual(short, 'parking', 'x'))).toEqual(['subletting', 'x', 'own', 'no-smoking']);
    expect(ids(addUsual(short, 'rent', 'x'))).toEqual(['x', 'subletting', 'own', 'no-smoking']);
    expect(addUsual(short, 'zebra', 'x')).toBe(short);
  });

  it('knows a ready-made clause by its name or its title', () => {
    const items = [
      { id: 'lease.parking', title: 'Where to park' },
      { id: 'made-up', title: ' renters insurance ' },
    ];
    expect(readyIn(items, 'parking')).toBe(items[0]);
    expect(readyIn(items, 'insurance')).toBe(items[1]);
    expect(readyIn(items, 'subletting')).toBeUndefined();
  });

  it('changes Lessor and Lessee to Landlord and Tenant, except in the federal lead warning', () => {
    const old = {
      ...start,
      items: [
        { ...start.items[0], title: 'Lessor’s duties', body: 'LESSOR will notify the Lessee and all lessees.' },
        { ...start.items[1], title: 'Lead-based paint', body: 'Lessees must also receive a pamphlet.' },
      ],
    };
    expect(hasOldPartyNames(old)).toBe(true);
    const next = withModernPartyNames(old);
    expect(next.items[0]).toMatchObject({
      title: 'Landlord’s duties',
      body: 'LANDLORD will notify the Tenant and all tenants.',
    });
    expect(next.items[1].body).toBe('Lessees must also receive a pamphlet.');
    expect(hasOldPartyNames(next)).toBe(false);
    expect(modernPartyNames('A lesson for the lesser lessor')).toBe('A lesson for the lesser landlord');
  });
});

describe('stored content', () => {
  it('survives junk and keeps unfinished work', () => {
    const content = cleanContent({
      name: 7,
      state: 'Texas',
      items: [
        { id: 'same', section: 'RULE', title: '', body: null },
        { id: 'same', section: 'NOPE', title: 'Two', includeWhen: 'SOMETIMES' },
        null,
      ],
      defaultFees: { graceDays: 'soon' },
      values: { ok: 'yes', 'Bad key': 'no', number: 5 },
    });
    expect(content).toMatchObject({ name: '7', state: 'TX', values: { ok: 'yes' } });
    // Terms come before rules, and every id is usable once.
    expect(content.items.map((item) => item.section)).toEqual(['CLAUSE', 'CLAUSE', 'RULE']);
    expect(new Set(ids(content)).size).toBe(3);
    expect(content.items.every((item) => item.includeWhen === 'ALWAYS')).toBe(true);
    expect(contentProblems(content).map((problem) => problem.part)).toContain('graceDays');
  });

  it('keeps a due day and pets only where they differ from most leases', () => {
    expect(cleanFees({})).toEqual({
      lateFee: '75', graceDays: 5, moveInFee: '', petDeposit: '', returnedPaymentFee: '', keyFee: '',
    });
    expect(cleanFees({ rentDueDay: 5, petsAllowed: true })).toMatchObject({ rentDueDay: 5, petsAllowed: true });
    for (const rentDueDay of [0, 1, 29, 2.5, 'soon', null])
      expect(cleanFees({ rentDueDay }), String(rentDueDay)).not.toHaveProperty('rentDueDay');
    for (const petsAllowed of [false, 'yes', 1])
      expect(cleanFees({ petsAllowed }), String(petsAllowed)).not.toHaveProperty('petsAllowed');
    // So a template saved before these existed is still the same one.
    const before = genericContent('General');
    expect(sameContent(before, { ...before, defaultFees: { ...before.defaultFees, rentDueDay: 1 } })).toBe(true);
    expect(sameContent(before, { ...before, defaultFees: { ...before.defaultFees, rentDueDay: 5 } })).toBe(false);
  });

  it('reports what stops a lease from being published, by clause', () => {
    const broken = {
      ...lease(['a'], ['b']),
      name: ' ',
      items: [
        { ...lease(['a']).items[0], title: ' ' },
        { ...lease(['b']).items[0], body: 'x'.repeat(LIMITS.body + 1) },
      ],
      defaultFees: { ...genericContent('').defaultFees, lateFee: 'a lot', graceDays: 40 },
    };
    expect(contentProblems(broken).map(({ part, itemId }) => [part, itemId])).toEqual([
      ['name', undefined], ['title', 'a'], ['body', 'b'], ['lateFee', undefined], ['graceDays', undefined],
    ]);
    expect(contentProblems({ ...broken, items: [] })[1]).toMatchObject({ part: 'clauses' });
  });

  it('ignores spacing and empty values when comparing', () => {
    const one = lease(['a']);
    const two = { ...one, name: ' Test ', values: { ...one.values, unused: ' ' } };
    expect(sameContent(one, two)).toBe(true);
    expect(sameContent(one, updateItem(one, 'a', { body: 'other' }))).toBe(false);
    expect(finishContent(two).values).not.toHaveProperty('unused');
  });

  it('turns one lease’s wording into a template without the tenant in it', () => {
    const template = { ...genericContent('General'), id: 't', version: 2 };
    const content = contentFromLease(
      template,
      {
        guests: { included: false },
        rent: { body: 'Rent is {{monthly_rent}}, by bank transfer only.' },
        pets: { included: true },
        own: { included: true, section: 'RULE', title: 'Garden', body: 'Water it.', bold: true },
        subletting: { bold: true },
      },
      { approved_pets: 'Rex the dog', guest_max_days: '10', gate_code: '1234' },
      'Harbor lease',
    );
    expect(content.name).toBe('Harbor lease');
    expect(ids(content)).not.toContain('guests');
    expect(content.items.find((item) => item.id === 'rent')?.body).toBe('Rent is {{monthly_rent}}, by bank transfer only.');
    expect(content.items.find((item) => item.id === 'pets')?.includeWhen).toBe('ALWAYS');
    expect(content.items.find((item) => item.title === 'Garden')).toMatchObject({ section: 'RULE', bold: true });
    expect(content.items.find((item) => item.id === 'subletting')?.bold).toBe(true);
    expect(content.items.find((item) => item.id === 'rent')?.bold).toBeUndefined();
    expect(content.values).toMatchObject({ guest_max_days: '10', gate_code: '1234' });
    expect(JSON.stringify(content)).not.toContain('Rex');
    expect(contentProblems(content)).toEqual([]);
  });
});

describe('the usual terms of a template', () => {
  const fees = { lateFee: '50', graceDays: 3, moveInFee: '', petDeposit: '250', keyFee: '0' };

  it('are what the wording says, and only what is charged', () => {
    expect(usualValues({ ...fees, rentDueDay: 15 })).toEqual({
      rent_due_day: '15th',
      grace_period_days: '3',
      late_fee: '$50.00',
      pet_deposit: '$250.00',
    });
    // An amount that is not one, or days nobody can read, say nothing.
    expect(usualValues({ ...fees, lateFee: 'a lot', petDeposit: '', graceDays: -1 })).toEqual({ rent_due_day: '1st' });
  });

  it('decide which clauses a new lease has', () => {
    const usual = usualConditions({ defaultFees: fees });
    const has = (...conditions: Parameters<typeof usual.has>[0][]) => conditions.map((one) => usual.has(one));
    expect(has('NO_PETS', 'LATE_FEE')).toEqual([true, true]);
    // A deposit for pets nobody may keep is not charged.
    expect(has('PETS_ALLOWED', 'PET_DEPOSIT', 'KEY_FEE', 'MOVE_IN_FEE', 'RETURNED_FEE')).toEqual(Array(5).fill(false));
    const pets = usualConditions({ defaultFees: { ...fees, petsAllowed: true, lateFee: '' } });
    expect([pets.has('PETS_ALLOWED'), pets.has('PET_DEPOSIT'), pets.has('NO_PETS'), pets.has('LATE_FEE')])
      .toEqual([true, true, false, false]);
  });

  it('show in the preview, whose dates follow the due day', () => {
    const content = { ...genericContent('General'), defaultFees: { ...fees, rentDueDay: 5 } };
    const terms = (defaultFees: TemplateContent['defaultFees']) =>
      resolveTerms({ ...content, id: 'lease', version: 1 }, sampleContext(usualConditions({ defaultFees }), defaultFees))
        .filter((term) => term.included).map((term) => term.body).join('\n');
    const later = terms(content.defaultFees);
    expect(later).toContain('due in advance on the 5th day of each month');
    expect(later).toContain('one late fee of $50.00');
    // A lease that starts on the due day has no part of a month to pay for.
    expect(later).toMatch(/begins on \w+ 5, 2027 and ends on \w+ 4, 2028/);
    expect(terms(fees)).toMatch(/begins on \w+ 1, 2027 and ends on \w+ \d+, 2028/);
  });

  it('can be switched off in every state’s lease: smoking and subletting each have one clause', () => {
    for (const code of [null, ...STATE_CODES]) {
      const { items } = code ? stateLease(code) : genericContent('General');
      for (const [subject, slug] of [['Smoking', 'smoke-free'], ['Subletting', 'subletting']]) {
        const say = items.filter((item) => statementsOf(item.title, item.body).has(subject));
        expect(say.map((item) => item.id), `${code} ${subject}`).toEqual([slug]);
      }
    }
  });
});
