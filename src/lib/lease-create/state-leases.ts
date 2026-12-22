import { GENERIC_FEES, GENERIC_VALUES, genericContent } from './generic-lease';
import { STATE_LAW } from './state-law';
import { cleanFees } from './template-content';
import type { IncludeWhen, TemplateContent, TemplateItem } from './templates';
import { stateCode, STATE_NAMES, type StateCode } from './us-states';

export type LocalField =
  | 'deposit_return_period'
  | 'entry_notice'
  | 'landlord_notice_period'
  | 'tenant_notice_period'
  | 'move_in_report_days';

/** Where a rule comes from. */
export type Source = { cite: string; url?: string };
/** A value as it reads in the lease. */
export type LocalRule = Source & { value: string };
export type StateDisclosure = Source & {
  id: string;
  title: string;
  body: string;
  includeWhen?: IncludeWhen;
};
/** The most a late fee can be: a share of the monthly rent, a flat amount, or both. */
export type LateFeeCap = Source & {
  percent?: number;
  flat?: number;
  /** Which limit applies when there are two. */
  take?: 'greater' | 'lesser';
};
export type StateLaw = {
  rules: Partial<Record<LocalField, LocalRule>>;
  /** Most deposit allowed, in months of rent. */
  depositMonths?: Source & { months: number };
  /** Days that must pass before a late fee. */
  graceDays?: Source & { days: number };
  lateFeeCap?: LateFeeCap;
  disclosures?: StateDisclosure[];
};

/** When the state rules were last checked. */
export const LAW_CHECKED = 'December 2026';

export const stateLaw = (state: string | null | undefined): StateLaw | null => {
  const code = stateCode(state);
  return code ? (STATE_LAW[code] ?? null) : null;
};

export const localRule = (state: string | null | undefined, key: string): LocalRule | undefined =>
  stateLaw(state)?.rules[key as LocalField];

const dollars = (amount: number) =>
  amount.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 });

/** The most a deposit can be for this rent, or null when the state sets no limit we know of. */
export function depositLimit(state: string | null | undefined, rent: number) {
  const cap = stateLaw(state)?.depositMonths;
  return cap && rent > 0 ? { ...cap, amount: Math.floor(cap.months * rent * 100) / 100 } : null;
}

export function lateFeeLimit(state: string | null | undefined, rent: number) {
  const cap = stateLaw(state)?.lateFeeCap;
  if (!cap || rent <= 0) return null;
  const share = cap.percent === undefined ? undefined : Math.floor(cap.percent * rent) / 100;
  const limits = [share, cap.flat].filter((limit): limit is number => limit !== undefined);
  if (!limits.length) return null;
  const amount = cap.take === 'greater' ? Math.max(...limits) : Math.min(...limits);
  const parts = [
    cap.percent === undefined ? '' : `${cap.percent}% of rent`,
    cap.flat === undefined ? '' : dollars(cap.flat),
  ].filter(Boolean);
  return {
    ...cap,
    amount,
    text: parts.length > 1 ? `the ${cap.take} of ${parts.join(' or ')}` : parts[0],
  };
}

const slugFor = (code: StateCode, disclosure: StateDisclosure) =>
  `${code.toLowerCase()}-${disclosure.id}`;
const LAW_OF = 'The law where the Premises are located';
const lawOf = (code: StateCode | null) => (code ? `${STATE_NAMES[code]} law` : LAW_OF);

/** A state's disclosures as clauses. */
export const stateDisclosures = (
  code: StateCode,
  makeId: (slug: string) => string = (slug) => slug,
): Omit<TemplateItem, 'order'>[] =>
  (STATE_LAW[code]?.disclosures ?? []).map((disclosure) => ({
    id: makeId(slugFor(code, disclosure)),
    section: 'DISCLOSURE',
    title: disclosure.title,
    body: disclosure.body,
    includeWhen: disclosure.includeWhen ?? 'ALWAYS',
    required: true,
  }));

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
    if (current && current !== before[key]?.value && current !== GENERIC_VALUES[key]) continue;
    values[key] = after[key]?.value ?? GENERIC_VALUES[key];
  }

  const old = from ? stateDisclosures(from) : [];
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
    items: [...kept, ...added].map((item, order) => ({ ...item, order })),
  };
}

/** The general lease with one state's deadlines, limits and disclosures. */
export function stateLease(code: StateCode): TemplateContent {
  const law = STATE_LAW[code];
  return {
    ...applyState(genericContent(`${STATE_NAMES[code]} lease`), code),
    defaultFees: cleanFees({
      ...GENERIC_FEES,
      ...(law?.lateFeeCap || law?.graceDays ? stateLateFee(law) : {}),
    }),
  };
}

/** A starting late fee that stays inside the state's limit at ordinary rents. */
function stateLateFee(law: StateLaw) {
  const cap = law.lateFeeCap;
  const typical = 1500;
  const share = cap?.percent === undefined ? Infinity : (cap.percent * typical) / 100;
  const flat = cap?.flat ?? Infinity;
  const most = cap?.take === 'greater' ? Math.max(...[share, flat].filter(Number.isFinite), 0) : Math.min(share, flat);
  const fee = Number.isFinite(most) && cap ? Math.min(75, Math.floor(most)) : 75;
  return {
    lateFee: String(fee),
    graceDays: Math.max(GENERIC_FEES.graceDays, law.graceDays?.days ?? 0),
  };
}
