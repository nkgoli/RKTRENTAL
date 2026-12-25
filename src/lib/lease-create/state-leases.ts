import { amountText } from './format';
import { GENERIC_FEES, GENERIC_VALUES, genericContent } from './generic-lease';
import { STATE_LAW } from './state-law';
import type { LateFeeCap, LocalField, LocalRule, StateLaw, StateNotice } from './state-rules';
import { cleanFees } from './template-content';
import type { TemplateContent, TemplateItem } from './templates';
import { stateCode, STATE_NAMES, type StateCode } from './us-states';

export type { LocalField, LocalRule, StateLaw } from './state-rules';

/** When the state rules were last checked. */
export const LAW_CHECKED = 'December 2026';

export const stateLaw = (state: string | null | undefined): StateLaw | null => {
  const code = stateCode(state);
  return code ? STATE_LAW[code] : null;
};

/** The most a deposit can be for this rent, or null when the state sets no limit we know of. */
export function depositLimit(state: string | null | undefined, rent: number) {
  const cap = stateLaw(state)?.depositMonths;
  if (!cap || rent <= 0 || (cap.rentUpTo && rent > cap.rentUpTo)) return null;
  return { ...cap, amount: Math.floor(cap.months * rent * 100) / 100 };
}

function capAmount(cap: LateFeeCap, rent: number, unpaid = rent): number {
  const of = cap.ofUnpaid ? unpaid : rent;
  const share = cap.percent === undefined ? [] : [Math.floor(cap.percent * of) / 100];
  const flat = cap.flatOver && rent > cap.flatOver.rent ? cap.flatOver.flat : cap.flat;
  const limits = [...share, ...(flat === undefined ? [] : [flat])];
  return cap.take === 'greater' ? Math.max(...limits) : Math.min(...limits);
}

/**
 * The most a late fee can be for this rent, or null when the state sets no limit we know of. Where the
 * limit is a share of what is unpaid, it is lower once part of the rent is there.
 */
export function lateFeeLimit(state: string | null | undefined, rent: number, unpaid = rent) {
  const cap = stateLaw(state)?.lateFeeCap;
  return cap && rent > 0 ? { ...cap, amount: capAmount(cap, rent, unpaid) } : null;
}

const LAW_OF = 'The law where the Premises are located';
const lawOf = (code: StateCode | null) => (code ? `${STATE_NAMES[code]} law` : LAW_OF);
const slugFor = (code: StateCode, notice: StateNotice) => `${code.toLowerCase()}-${notice.id}`;
/** A ready-made clause; `replaces` names the one it cannot stand beside, by the end of its id. */
export type ReadyClause = Omit<TemplateItem, 'order'> & { replaces?: string };
const asItem = (code: StateCode, notice: StateNotice, id: string): ReadyClause => ({
  id,
  section: 'DISCLOSURE',
  title: notice.title,
  body: notice.body,
  includeWhen: notice.includeWhen ?? 'ALWAYS',
  required: true,
  ...(notice.bold ? { bold: true } : {}),
  ...(notice.replaces ? { replaces: `${code.toLowerCase()}-${notice.replaces}` } : {}),
});

/** The notices a state wants in every lease, as clauses. */
export const stateDisclosures = (
  code: StateCode,
  makeId: (slug: string) => string = (slug) => slug,
): ReadyClause[] =>
  (STATE_LAW[code].disclosures ?? []).map((notice) =>
    asItem(code, notice, makeId(slugFor(code, notice))),
  );

/** Notices for some of a state's leases only. */
export const optionalDisclosures = (code: StateCode): ReadyClause[] =>
  (STATE_LAW[code].optional ?? []).map((notice) => ({
    ...asItem(code, notice, slugFor(code, notice)),
    required: false,
  }));

/** The law behind a clause that came with a state's lease. Clause ids end in the notice's own id. */
export function sourceOf(itemId: string): { cite: string; url: string } | null {
  const slug = itemId.split('.').pop()!;
  const code = stateCode(slug.slice(0, 2));
  if (!code || slug[2] !== '-') return null;
  const law = STATE_LAW[code];
  const notice = [...(law.disclosures ?? []), ...(law.optional ?? [])].find(
    ({ id }) => id === slug.slice(3),
  );
  return notice ? { cite: notice.cite, url: notice.url } : null;
}

/** What a lease for this state starts with. */
const startOf = (rule: LocalRule | undefined, key: LocalField): string =>
  rule?.start ?? rule?.value ?? GENERIC_VALUES[key];

/**
 * Moves a lease to another state, or to none. Deadlines, disclosures and the governing law change
 * wherever they still say what the last state or the general lease said; anything a manager wrote
 * stays as it is.
 */
export function applyState(
  content: TemplateContent,
  state: string | null,
  makeId?: (slug: string) => string,
): TemplateContent {
  const to = stateCode(state);
  const from = stateCode(content.state);
  if (to === from) return content;
  const before = stateLaw(from)?.rules ?? {};
  const after = stateLaw(to)?.rules ?? {};
  const values = { ...content.values };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<LocalField>) {
    const current = values[key]?.trim();
    const untouched = [before[key]?.value, startOf(before[key], key), GENERIC_VALUES[key]];
    if (current && !untouched.includes(current)) continue;
    values[key] = startOf(after[key], key);
  }

  const old = from ? [...stateDisclosures(from), ...optionalDisclosures(from)] : [];
  const kept = content.items
    .filter((item) => !old.some((gone) => gone.title === item.title && gone.body === item.body))
    .map((item) =>
      item.body.includes(lawOf(from))
        ? { ...item, body: item.body.replace(lawOf(from), lawOf(to)) }
        : item,
    );
  const titles = new Set(kept.map((item) => item.title.trim().toLowerCase()));
  const added = to
    ? stateDisclosures(to, makeId).filter((item) => !titles.has(item.title.toLowerCase()))
    : [];
  return {
    ...content,
    state: to,
    values,
    items: [
      ...kept,
      ...added.map(({ id, section, title, body, includeWhen, required, bold }) => ({
        id, section, title, body, includeWhen, required, ...(bold ? { bold } : {}),
      })),
    ].map((item, order) => ({ ...item, order })),
  };
}

/** The rent a starting late fee is worked out for. A lease checks its own rent. */
const TYPICAL_RENT = 1500;

/** The general lease with one state's deadlines, limits and disclosures. */
export function stateLease(code: StateCode): TemplateContent {
  const law = STATE_LAW[code];
  const most = law.lateFeeCap ? Math.floor(capAmount(law.lateFeeCap, TYPICAL_RENT)) : Infinity;
  return {
    ...applyState(genericContent(`${STATE_NAMES[code]} lease`), code),
    defaultFees: cleanFees({
      ...GENERIC_FEES,
      lateFee: String(Math.min(Number(GENERIC_FEES.lateFee), most)),
      graceDays: Math.max(GENERIC_FEES.graceDays, law.graceDays?.days ?? 0),
      ...law.fees,
    }),
  };
}

export type LimitProblem = {
  part: 'deposit' | 'lateFee' | 'graceDays';
  message: string;
  /** What to use instead. */
  fix: string;
  cite: string;
  url: string;
};

/** Where a lease's own amounts go past a limit its state sets. */
export function limitProblems(
  state: string | null | undefined,
  lease: { rent: number; deposit: number; petDeposit: number; lateFee: number; graceDays: number },
): LimitProblem[] {
  const code = stateCode(state);
  const law = stateLaw(state);
  if (!code || !law || lease.rent <= 0) return [];
  const problems: LimitProblem[] = [];
  const deposit = depositLimit(code, lease.rent);
  const pets = deposit?.withPets ? lease.petDeposit : 0;
  if (deposit && lease.deposit > 0 && lease.deposit + pets > deposit.amount) {
    const most = Math.max(0, deposit.amount - pets);
    problems.push({
      part: 'deposit',
      message: `${STATE_NAMES[code]} limit: ${amountText(deposit.amount.toFixed(2))}${pets ? ' with the pet deposit' : ''}${deposit.note ? ` (${deposit.note})` : ''}`,
      fix: most.toFixed(2),
      cite: deposit.cite,
      url: deposit.url,
    });
  }
  const fee = lateFeeLimit(code, lease.rent);
  if (fee && lease.lateFee > fee.amount)
    problems.push({
      part: 'lateFee',
      message: `${STATE_NAMES[code]} limit: ${amountText(fee.amount.toFixed(2))}`,
      fix: fee.amount.toFixed(2),
      cite: fee.cite,
      url: fee.url,
    });
  if (law.graceDays && lease.lateFee > 0 && lease.graceDays < law.graceDays.days)
    problems.push({
      part: 'graceDays',
      message: `${STATE_NAMES[code]} minimum: ${law.graceDays.days} days`,
      fix: String(law.graceDays.days),
      cite: law.graceDays.cite,
      url: law.graceDays.url,
    });
  return problems;
}
