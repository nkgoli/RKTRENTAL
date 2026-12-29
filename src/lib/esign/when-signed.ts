import { homeName } from '@/lib/homes/plan';
import { coerceDraft } from '@/lib/lease-create/draft-model';
import { addressText, listText, onlyOccupants } from '@/lib/lease-create/format';
import { termOf } from '@/lib/lease-create/validation';
import type { LeaseTermName } from '@/lib/leases/current';
import { term } from '@/lib/leases/format';
import { graceText } from '@/lib/leases/term-fields';
import { formatUsd, readExtras, toCents, type Cents } from '@/lib/ledger/core';
import {
  extraViews,
  listed,
  onPaper,
  partText,
  whenText,
  type ExtraView,
} from '@/lib/ledger/extras';
import { changeText } from '@/lib/ledger/steps';
import { formatDate } from '@/lib/properties/format';
import { namesThem } from './signers';

/**
 * What a lease said when it was signed, where it has been changed since and the signatures were kept.
 * Whoever reads it finds the one beside the other.
 */

type Terms = {
  unitId: string;
  startDate: Date;
  endDate: Date;
  term: LeaseTermName;
  rentCents: Cents;
  dueDay: number;
  /** What is charged with the rent, or taken off it. */
  extras: readonly ExtraView[];
  lateFeeCents: Cents;
  graceDays: number;
  depositCents: Cents;
  petDepositCents: Cents;
  occupants: string | null;
  tenants: readonly { id: string; name: string }[];
};

export type WhenSigned = Partial<
  Record<
    | ('home' | 'term' | 'rent' | 'extras' | 'lateFee' | 'deposit' | 'tenants' | 'occupants')
    /** Its tenants and its other occupants together, where those aren't the same people any more. */
    | 'people',
    string
  >
>;

const amount = (cents: Cents) => (cents ? formatUsd(cents) : 'none');
/** The same words in the middle of a line. */
const inside = (text: string) => (text ? [text[0].toLowerCase() + text.slice(1)] : []);

/** "Parking $50, Move-in special −$100 until Mar 31, 2027" */
const extrasText = (extras: Terms['extras']) =>
  listed(extras)
    .map((extra) => [partText(extra, formatUsd), ...inside(whenText(extra))].join(' '))
    .join(', ') || 'none';

const factsOf = (
  terms: Omit<Terms, 'unitId' | 'tenants'>,
): Omit<Required<WhenSigned>, 'home' | 'rent' | 'tenants' | 'people'> => {
  const { startDate, endDate, extras, graceDays, petDepositCents } = terms;
  const late = graceDays ? `after ${graceText(graceDays)}` : 'after the due day';
  return {
    term:
      terms.term === 'MONTHLY'
        ? `month to month from ${formatDate(startDate)}`
        : `${term(startDate, endDate)}${terms.term === 'FIXED' ? '' : ', then month to month'}`,
    extras: extrasText(extras),
    lateFee: terms.lateFeeCents ? `${formatUsd(terms.lateFeeCents)} ${late}` : 'none',
    deposit: [
      amount(terms.depositCents),
      ...(petDepositCents ? [`${formatUsd(petDepositCents)} for pets`] : []),
    ].join(' + '),
    occupants: terms.occupants?.trim() || 'none',
  };
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** The home it was signed for, where that isn't the one it is for today. */
function otherHome({ unit, property }: Record<string, unknown>, unitId: string, address?: string) {
  const { id, number } = record(unit);
  const { name, street, city, state, postalCode } = record(property) as Record<string, string>;
  if (typeof id !== 'string' || id === unitId || typeof number !== 'string' || !name) return null;
  // A house has a number, too, that nobody has ever seen. Its lease doesn't name one.
  const isImplicit = address === addressText({ street, city, state, postalCode });
  return homeName({ number, isImplicit, property: { name } });
}

/** Everybody who lives there. Some tenants are written down among the occupants, too. */
const everyone = (tenants: readonly { name: string }[], occupants: string | null) => {
  const names = tenants.map(({ name }) => name).join(', ');
  return [names, onlyOccupants(occupants?.trim() ?? '', names)].filter(Boolean).join(', ');
};

/** The tenants who signed it, in the order it names them. */
const signersOf = (parties: unknown, order: readonly string[]) =>
  (Array.isArray(parties) ? parties : [])
    .map(record)
    .flatMap(({ role, tenantId: id, expectedName: name }) =>
      role === 'TENANT' && typeof id === 'string' && typeof name === 'string' ? { id, name } : [],
    )
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

/** By the snapshot that was frozen when it was sent. What an older one leaves out is unknown. */
export function whenSigned(snapshot: unknown, now: Terms, today = new Date()): WhenSigned {
  const { wizard, parties, ...signed } = record(snapshot);
  const draft = wizard ? coerceDraft(wizard) : null;
  const read = <T>(name: string, take: (text: string) => T, otherwise: T): T =>
    typeof signed[name] === 'string' ? take(signed[name]) : otherwise;
  const count = (name: string, otherwise: number) =>
    typeof signed[name] === 'number' ? signed[name] : otherwise;
  const date = (text: string) => new Date(text);
  const rented = {
    startDate: read('startDate', date, now.startDate),
    endDate: read('endDate', date, now.endDate),
    term: draft ? termOf(draft) : now.term,
  };
  const [rentCents, dueDay] = [
    read('monthlyRent', toCents, now.rentCents),
    count('rentDueDay', now.dueDay),
  ];
  const then: Omit<Terms, 'unitId' | 'tenants'> = {
    ...{ ...rented, rentCents, dueDay },
    // One that says what the rent is, and nothing about them, had none.
    extras: read(
      'monthlyRent',
      () =>
        extraViews(
          onPaper({
            ...{ ...rented, monthlyRentCents: rentCents, rentDueDay: dueDay },
            extras: readExtras(signed.rentExtras),
          }),
          [],
          today,
        ),
      now.extras,
    ),
    lateFeeCents: read('lateFee', toCents, now.lateFeeCents),
    graceDays: count('graceDays', now.graceDays),
    depositCents: read('deposit', toCents, now.depositCents),
    petDepositCents: read('petDeposit', toCents, now.petDepositCents),
    occupants: Object.hasOwn(signed, 'occupants')
      ? read('occupants', (text) => text, '')
      : now.occupants,
  };
  const other = <T>(before: T, after: T) => (before === after ? null : before);
  const rent = changeText({
    rentCents: other(then.rentCents, now.rentCents),
    dueDay: other(then.dueDay, now.dueDay),
  });
  const facts = factsOf(now);
  const said: [keyof WhenSigned, string][] = rent ? [['rent', rent]] : [];
  const home = otherHome(signed, now.unitId, draft?.propertyAddress);
  if (home) said.push(['home', home]);
  for (const [name, text] of Object.entries(factsOf(then)) as [keyof typeof facts, string][])
    if (text !== facts[name]) said.push([name, text]);

  const signers = signersOf(parties, [draft?.primaryTenantId ?? '', ...(draft?.tenantIds ?? [])]);
  // Somebody whose name has been put right is still the same person.
  const isThem = namesThem(
    signers.map(({ id }) => id),
    now.tenants.map(({ id }) => id),
  );
  if (signers.length && !isThem) said.push(['tenants', listText(signers.map(({ name }) => name))]);
  if (said.some(([name]) => name === 'tenants' || name === 'occupants')) {
    const before = everyone(signers, then.occupants);
    const since = everyone(now.tenants, now.occupants);
    if (onlyOccupants(before, since) || onlyOccupants(since, before))
      said.push(['people', before || 'none']);
  }
  return Object.fromEntries(said.map(([name, text]) => [name, `When signed: ${text}`]));
}

type Amount = { toString(): string };

/** The same for a lease as it is stored, and what it asks for today. */
export const signedTerms = (
  snapshot: unknown,
  lease: Pick<Terms, 'unitId' | 'startDate' | 'endDate' | 'term' | 'graceDays' | 'occupants'> & {
    lateFee: Amount;
    deposit: Amount;
    petDeposit: Amount;
    tenants: readonly { tenantId: string; tenant: { name: string } }[];
  },
  rent: Pick<Terms, 'rentCents' | 'dueDay' | 'extras'>,
  now = new Date(),
): WhenSigned =>
  whenSigned(
    snapshot,
    {
      ...lease,
      ...rent,
      lateFeeCents: toCents(lease.lateFee),
      depositCents: toCents(lease.deposit),
      petDepositCents: toCents(lease.petDeposit),
      tenants: lease.tenants.map(({ tenantId: id, tenant: { name } }) => ({ id, name })),
    },
    now,
  );
