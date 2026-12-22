import { STATE_NAMES } from './us-states';

/** What some wording says about one subject: a key to compare, and the words for it. */
export type Said = Map<string, string>;

export type Subject = {
  name: string;
  /** A sentence is about this when it matches all of `about` and not `not`. */
  about: RegExp[];
  not?: RegExp;
  /** The sentence, the one before it or the clause title also has to match this. */
  near?: RegExp;
  /** The lease field that holds the real value, so a typed amount can be compared with it. */
  field?: string;
  /** How the field's value reads in a sentence, when it needs more than the value. */
  phrase?: (value: string) => string;
  /** Allowed / not allowed / needs consent, which compare differently from amounts. */
  permission?: boolean;
  read: (sentence: string) => Said;
};

const said = (...entries: [string, string][]): Said => new Map(entries);

const TOKEN = '\\{\\{[a-z][a-z0-9_]*\\}\\}';
const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  twelve: 12, fourteen: 14, fifteen: 15, twenty: 20, 'twenty-one': 21, 'twenty-four': 24,
  thirty: 30, 'forty-five': 45, 'forty-eight': 48, sixty: 60, 'seventy-two': 72, ninety: 90,
};
const NUMBER = `\\d[\\d,]*|${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')}|${TOKEN}`;
const toNumber = (text: string): string =>
  String(WORDS[text.toLowerCase()] ?? text.replaceAll(',', ''));

const HOURS: Record<string, number> = { hour: 1, day: 24, night: 24, week: 168, month: 720, year: 8640 };
const SPAN = `(?<![\\w.$])(${NUMBER})(?:\\s*\\(\\d+\\))?[\\s-]+(?:(business|working)\\s+|(?:full|calendar|consecutive)\\s+)?(hour|day|night|week|month|year)s?\\b(?![’']s? (?:of )?rent\\b)`;

/** "30 days", "thirty (30) days" and "one month" are the same length of time; "one month’s rent" is money. */
function lengths(sentence: string): { key: string; text: string; index: number }[] {
  return [...sentence.matchAll(new RegExp(SPAN, 'gi'))].map((match) => {
    const [text, amount, business, unit] = match;
    const value = toNumber(amount);
    const key = /^\d+$/.test(value)
      ? `${Number(value) * HOURS[unit.toLowerCase()]}h`
      : `${value} ${unit.toLowerCase()}`;
    return { key: key + (business ? ' business' : ''), text, index: match.index };
  });
}
const time = (sentence: string): Said => new Map(lengths(sentence).map(({ key, text }) => [key, text]));

/** The stay itself, not the period it is counted in: 14 days "in any six-month period". */
function stay(sentence: string): Said {
  const counted = new RegExp(
    `\\b(?:in|within|during|per|over|out of|every|each)\\s+(?:any|a|an|each|every|one|the)?\\s*(?:rolling\\s+)?${SPAN}`,
    'gi',
  );
  return new Map(lengths(sentence.replace(counted, ' ')).slice(0, 1).map(({ key, text }) => [key, text]));
}

/** "up to 5%" is a limit, not the amount. */
const LIMIT = /(?:up to|no more than|not (?:to )?exceed(?:ing)?|at most|maximum(?: of)?|less than|more than|over)\s*$/i;
const money = (field: string) => (sentence: string): Said => {
  const amounts: Said = new Map();
  const pattern = /\$\s?\d[\d,]*(?:\.\d{1,2})?|\b\d+(?:\.\d+)?\s?(?:%|percent\b)|\{\{([a-z][a-z0-9_]*)\}\}/gi;
  for (const match of sentence.matchAll(pattern)) {
    const [text, token] = match;
    if (LIMIT.test(sentence.slice(0, match.index))) continue;
    if (token) {
      if (token === field) amounts.set(text, text);
      continue;
    }
    const value = Number(text.replace(/[^\d.]/g, ''));
    amounts.set(/[%p]/i.test(text) ? `${value}%` : `$${value}`, text);
  }
  return amounts;
};

const distance = (sentence: string): Said =>
  new Map(
    [...sentence.matchAll(new RegExp(`(${NUMBER})[\\s-]+(?:feet|foot|ft)\\b`, 'gi'))].map(
      ([text, amount]) => [toNumber(amount), text],
    ),
  );

/** "10 pm – 7 am" and "10:00 p.m. to 7:00 a.m." are the same hours. */
function hours(sentence: string): Said {
  const times = [...sentence.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\b\.?/gi)].slice(0, 2);
  if (times.length < 2) return said();
  const key = times
    .map(([, hour, minute = '0', half]) => (Number(hour) % 12) * 60 + Number(minute) + (/p/i.test(half) ? 720 : 0))
    .join('-');
  const [from, to] = times;
  return said([key, sentence.slice(from.index, to.index + to[0].length)]);
}

const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, tenth: 10, fifteenth: 15 };
function dayOfMonth(sentence: string): Said {
  const pattern = new RegExp(
    `\\b(?:on|by|before) (?:the )?((?:\\d{1,2}(?:st|nd|rd|th)|${Object.keys(ORDINALS).join('|')})\\b|\\{\\{rent_due_day\\}\\})(?!\\s+(?:month|payment|year))`,
    'gi',
  );
  return new Map(
    [...sentence.matchAll(pattern)].map(([, day]) => [
      day.startsWith('{{') ? day : String(ORDINALS[day.toLowerCase()] ?? parseInt(day, 10)),
      day,
    ]),
  );
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const date = (field: string) => (sentence: string): Said => {
  const dates: Said = new Map();
  const pattern = new RegExp(
    `\\b(${MONTHS.map((month) => `${month.slice(0, 3)}(?:${month.slice(3)})?`).join('|')})\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})\\b|\\b(\\d{1,2})/(\\d{1,2})/(\\d{4}|\\d{2})\\b|\\{\\{${field}\\}\\}`,
    'gi',
  );
  for (const [text, name, day, year, month, slashDay, slashYear] of sentence.matchAll(pattern)) {
    if (text.startsWith('{{')) dates.set(text, text);
    else if (name)
      dates.set([year, MONTHS.findIndex((entry) => entry.startsWith(name.slice(0, 3).toLowerCase())) + 1, Number(day)].join('-'), text);
    else dates.set([slashYear.length === 2 ? `20${slashYear}` : slashYear, Number(month), Number(slashDay)].join('-'), text);
  }
  return dates;
};

const CONSENT =
  /\b(?:without|with|unless|needs?|requires?|get|gets|only|must (?:have|ask))\b.{0,70}\b(?:consents?|permission|approval|approves?|agrees?|allows? it)\b|\bapproved (?:in writing|by landlord)\b/i;
const REFUSES =
  /\b(?:may|must|shall|will|can|do|does|is|are)\s?(?:not|n[’']t)\b|\bcannot\b|\bnever\b|\bno one (?:may|can|will)\b|\b(?:prohibited|forbidden|banned)\b/gi;
const ALLOWS = /\b(?:may|can|allowed|permitted|welcome)\b/i;

/** Allowed, not allowed, or only with consent. */
const permission = (word: string) => (sentence: string): Said => {
  const about = new RegExp(`\\b(?:${word})\\b`, 'i');
  const none = new RegExp(`\\bno (?:\\w+ ){0,2}(?:${word})\\b`, 'i');
  const stances: Said = new Map();
  for (const part of sentence.split(/;|,? \b(?:but|however|although|while)\b/i)) {
    if (!about.test(part)) continue;
    if (CONSENT.test(part)) stances.set('ask', 'Needs consent');
    else if (none.test(part)) stances.set('no', 'Not allowed');
    else {
      const rest = part.replace(REFUSES, ' ');
      const refuses = rest !== part;
      const allows = ALLOWS.test(rest.replace(/\bbe (?:allowed|permitted)\b|\s(?:allowed|permitted)\b/gi, refuses ? ' ' : '$&'));
      if (refuses && !allows) stances.set('no', 'Not allowed');
      else if (allows && !refuses) stances.set('yes', 'Allowed');
    }
  }
  return stances;
};

const TENANT = 'tenants?|lessees?|residents?|renters?';
const LANDLORD = 'landlords?|lessors?|owners?|managers?|property management';
const side = (text: string): [string, string] =>
  new RegExp(`^(?:${TENANT})`, 'i').test(text) ? ['tenant', 'Tenant'] : ['landlord', 'Landlord'];

/** Who a sentence makes responsible for something. */
const party = (about: RegExp) => (sentence: string): Said => {
  const at = sentence.search(about);
  if (at < 0) return said();
  const before = sentence.slice(0, at);
  const after = sentence.slice(at);
  const by = new RegExp(`^[^.;]{0,60}?\\b(?:by|responsibility of|up to) (?:the )?(${TENANT}|${LANDLORD})\\b|^[^.;]{0,40}?\\b(?:is|are) (?:the )?(${TENANT}|${LANDLORD})[’']s?\\b`, 'i').exec(after);
  if (by) return said(side(by[1] ?? by[2]));
  if (/^[^.;]{0,60}\bincluded (?:in|with) (?:the )?rent\b/i.test(after) || /\brent includes\b/i.test(before))
    return said(['landlord', 'Landlord']);
  const doing = [...before.matchAll(new RegExp(`\\b(${TENANT}|${LANDLORD})\\b (?!(?:owes?|and|or)\\b)(?:also |then )?(\\w+)( not\\b|n[’']t\\b)?`, 'gi'))].at(-1);
  if (!doing || doing[3] || !/^(?:will|must|shall|is|are|agrees?|pays?|provides?|covers?|handles?|maintains?|mows?|removes?|clears?|replaces?|changes?|takes)$/i.test(doing[2]))
    return said();
  return said(side(doing[1]));
};

/** The first of these that the sentence says. */
const oneOf = (...options: [key: string, text: string, pattern: RegExp][]) => (sentence: string): Said => {
  const match = options.find(([, , pattern]) => pattern.test(sentence));
  return match ? said([match[0], match[1]]) : said();
};

const REFUND = oneOf(
  ['no', 'Nonrefundable', /\bnon-?refundable\b|\bnot (?:be )?refund(?:able|ed)\b/i],
  ['yes', 'Refundable', /\brefundable\b|\b(?:will|must|shall) (?:return|refund)\b|\bbe (?:returned|refunded)\b/i],
);

/** Notice that Landlord or Tenant has to give, when a sentence sets one for each of them. */
const noticeFrom = (who: 'landlord' | 'tenant') => (text: string): Said => {
  // "60 days once Tenant has lived there a year" is a notice of 60 days, then who gets the longer one.
  const sentence = text.replace(/\bonce\b[^(),.;]*/gi, (part) => ' '.repeat(part.length));
  const either = /\beither (?:party|side)\b|\bboth parties\b|\b(?:landlord|tenant) (?:or|and) (?:landlord|tenant)\b/i.test(sentence);
  const found: Said = new Map();
  for (const { key, text: length, index } of lengths(sentence)) {
    const before = sentence.slice(0, index);
    const after = sentence.slice(index + length.length);
    // "28 days after six months": the notice, then how long the tenancy has lasted. "Within 4 days
    // after moving out" is a deadline, not a notice.
    if (/\b(?:day|week|month)s?\s+after\s+$/i.test(before)) continue;
    if (/^\s+(?:after|of|from|following)\s+(?:mov|vacat|the (?:tenancy|lease)|leav)/i.test(after)) continue;
    const named = new RegExp(`^(?:[’']s?)?(?: written)?(?: notice)? (?:for|from|by) (?:the )?(${TENANT}|${LANDLORD})\\b`, 'i').exec(after);
    const owned = [...before.matchAll(new RegExp(`\\b(${TENANT}|${LANDLORD})(?:[’']s? (?:notice|is)| (?:will|must|shall|may|can|gives?|has|agrees?))\\b`, 'gi'))].at(-1);
    const giver = named?.[1] ?? (either ? who : owned?.[1]) ?? who;
    if (side(giver)[0] === who) found.set(key, length);
  }
  return found;
};

const LEAVES = /\b(?:mov(?:e|es|ing) out|vacat(?:e|es|ing)|end(?:s|ing)? (?:it|(?:the|this|a) (?:[\w-]+ )?(?:tenancy|lease))|terminat\w+|notice period)\b/i;
const notice = (who: 'landlord' | 'tenant', name: string): Subject => ({
  name,
  about: [LEAVES],
  near: /\bnotice\b/i,
  not: /\bend date\b|\brenew|\brent (?:change|increase)|\bearly\b|\bbefore the (?:end|term)\b|\benter|\bentry\b|\bmilitary\b|\bviolence\b|\bbreach|\bviolat|\bfails? to\b|\bdeposit\b|\boccupied\b|\bcause\b/i,
  read: noticeFrom(who),
});

const can = (name: string, word: string, not?: RegExp): Subject => ({
  name,
  about: [new RegExp(`\\b(?:${word})\\b`, 'i')],
  not,
  permission: true,
  read: permission(word),
});
const PAYS = /\b(?:pays?|paid|provides?|provided|covers?|responsible|responsibility|included|includes)\b/i;
const DOES = /\b(?:will|must|shall|responsible|responsibility|agrees?|provides?|pays?|maintains?|mows?|removes?|replaces?|changes?|handles?|takes care)\b/i;
const task = (name: string, about: RegExp, verb = DOES): Subject => ({
  name,
  about: [about, verb],
  not: /\breimburse/i,
  read: party(about),
});

const UTILITIES = {
  Electricity: /\belectric(?:ity|al service)?\b/i,
  Gas: /\b(?:natural )?gas\b/i,
  Water: /\bwater\b/i,
  Sewer: /\bsewer\b/i,
  Trash: /\b(?:trash|garbage)\b/i,
  Internet: /\binternet\b/i,
};
const UTILITY = new RegExp(
  `\\butilities\\b|\\{\\{(?:tenant|landlord)_paid_utilities\\}\\}|${Object.values(UTILITIES).map((pattern) => pattern.source).join('|')}`,
  'i',
);
/** Things in the home that share a word with a utility. */
const NOT_UTILITY =
  /\bgas (?:leak|grill|line|stove|range|oven|appliance|fireplace)|\b(?:hot|running|standing) water\b|\bwater (?:heater|leak|damage|filter|softener)|\b(?:trash|garbage) (?:bins?|cans?|bags?|containers?|chute|disposal|area|room)|\belectric(?:al)? (?:outlets?|systems?|panel|wiring|vehicles?|stove|range)|\breimburse/i;
const EVERY = 'all (?:of the |the |other )?utilities\\b(?!,? (?:except|other than|not|but))';

const STATES = Object.values(STATE_NAMES).sort((a, b) => b.length - a.length).join('|');

const days = (value: string) => `${value} days`;

/** Everything two clauses can disagree about. */
export const SUBJECTS: Subject[] = [
  { name: 'Start date', field: 'start_date', about: [/\b(?:lease|term|tenancy)\b/i, /\b(?:begin|start|commence)\w*\b/i], read: (text) => date('start_date')(text.split(/\b(?:and )?(?:end|expire|through|until)/i)[0]) },
  { name: 'End date', field: 'end_date', phrase: (value) => `ends ${value}`, about: [/\b(?:lease|term|tenancy)\b/i, /\b(?:end|expire|terminate)s?\b/i], read: (text) => date('end_date')(text.slice(text.search(/\b(?:end|expire|terminate)s?\b/i))) },
  { name: 'Lease length', about: [/\b(?:leased for|rented for|(?:lease|term) (?:is|of|will be|lasts|runs)|(?:month|year)s?[- ](?:lease|term))\b/i], not: /\bmonth[- ]to[- ]month\b|\bnotice\b/i, read: (text) => new Map([...time(text)].filter(([, length]) => /month|year/i.test(length))) },
  { name: 'After the end date', about: [/\b(?:renew\w*|month[- ]to[- ]month)\b/i], read: oneOf(
    ['stops', 'Ends', /\b(?:does|will|shall) not (?:\w+ )?renew\b|\bnot renew(?:ed)? (?:on its own|automatically)\b|\bno automatic renewal\b/i],
    ['goes on', 'Continues', /\b(?:continu|becom|convert|chang|roll|renew)\w*\b[^.]{0,30}\bmonth[- ]to[- ]month\b|\brenews? (?:automatically|for (?:another|an additional|a new))\b|\bautomatically (?:renews?|continues?|extends?)\b/i],
  ) },

  { name: 'Rent', field: 'monthly_rent', about: [/\brent\b/i, /\bmonth(?:ly)?\b|\brent (?:is|will be|of)\b/i], not: /\b(?:pet|storage|parking|garage|prorated|daily|market) rent\b|\b(?:late|deposit|instead|fee|fees|increase\w*|insurance|first month|last month|each day)\b/i, read: money('monthly_rent') },
  { name: 'Rent due day', field: 'rent_due_day', phrase: (value) => `on the ${value}`, about: [/\brent\b/i, /\b(?:due|paid|payable|pay)\b/i], not: /\bnotice\b|\blate\b|\breceived\b/i, read: dayOfMonth },
  { name: 'First rent payment', field: 'first_rent_date', phrase: (value) => `is due on ${value}`, about: [/\bfirst (?:rent payment|payment|rent)\b/i, /\bdue\b/i], not: /\bdeposit\b|\bfee\b/i, read: date('first_rent_date') },
  { name: 'Payment method', about: [/\bpay(?:s|ments?)?\b|\bpaid\b/i, /\brent\b|\btenant will pay\b/i, /\b(?:online|check|money order|certified funds|cash)\b/i], not: /\breturn|\bbounced\b|\bdeposit\b|\bnot\b|\bno cash\b/i, read: (text) => {
    const ways = ['online', 'check', 'money order', 'certified funds', 'cash', 'another method'].filter((way) => new RegExp(`\\b${way}`, 'i').test(text));
    return new Map(ways.map((way) => [way, way.charAt(0).toUpperCase() + way.slice(1)]));
  } },
  { name: 'Late fee', field: 'late_fee', about: [/\blate (?:payment )?(?:fee|charge)s?\b/i], read: (text) => /\bno late (?:fee|charge)/i.test(text) ? said(['$0', 'No late fee']) : money('late_fee')(text) },
  { name: 'Grace period', field: 'grace_period_days', phrase: days, about: [/\blate (?:payment )?(?:fee|charge)s?\b|\bgrace period\b/i], read: time },
  { name: 'Returned payment fee', field: 'returned_payment_fee', about: [/\b(?:returned|returns|bounced|dishonored|nsf|insufficient)\b/i, /\b(?:payments?|checks?|funds)\b/i], not: /\bdeposit\b/i, read: money('returned_payment_fee') },
  { name: 'Move-in fee', field: 'move_in_fee', about: [/\bmove-in fee\b/i], read: money('move_in_fee') },
  { name: 'Refund of the move-in fee', about: [/\bmove-in fee\b/i, /\b(?:non-?)?refund\w*\b/i], read: REFUND },
  { name: 'Key fee', field: 'key_fee', about: [/\bkeys?\b/i, /\b(?:pay|fee|charge|cost)\w*\b/i], not: /\block(?:ed)?[- ]?outs?\b|\bdeposit\b/i, read: money('key_fee') },
  { name: 'Pet rent', field: 'pet_rent', about: [/\bpet rent\b/i], read: money('pet_rent') },
  { name: 'Notice of a rent change', about: [/\brent\b/i, /\b(?:chang|increas|rais)\w+\b/i], near: /\bnotice\b/i, read: time },
  { name: 'Early move-out fee', about: [/\bfee\b|\bpaying\b/i, /\bbefore the end date\b|\bearly\b|\bterminat\w+\b/i], read: (text) => {
    const fees = money('early_termination_fee')(text);
    for (const [match, amount] of text.matchAll(new RegExp(`(${NUMBER}) months?[’']s? (?:of )?rent`, 'gi'))) fees.set(`${toNumber(amount)} months`, match);
    return fees;
  } },

  { name: 'Security deposit', field: 'security_deposit', about: [/\bsecurity deposit\b/i, /\b(?:is|of|will be|pay|pays)\b/i], not: /\bpet deposit\b|\binterest\b|\bwithin\b|\bmonth/i, read: money('security_deposit') },
  { name: 'Pet deposit', field: 'pet_deposit', about: [/\bpet deposit\b/i, /\b(?:is|of|will be|pay|pays)\b/i], not: /\bwithin\b/i, read: money('pet_deposit') },
  { name: 'Deposit return', about: [/\bdeposit\b|\breturn the rest\b/i, /\b(?:return|refund|send|mail|give back|account)\w*\b/i, /\b(?:within|later than|at most|less than)\b|\bdays? (?:after|of|from|following)\b/i], not: /\binterest\b|\bmove[sd]?[- ]in\b|\bbank\b|\breceipt\b|\breceiv\w+\b|\bdisput|\bobject/i, read: time },
  { name: 'Refund of the security deposit', about: [/\bdeposit\b/i, /\b(?:non-?)?refund\w*\b|\breturn\w*\b/i], not: /\bpet\b|\bfee\b|\binterest\b/i, read: REFUND },
  { name: 'Refund of the pet deposit', about: [/\bpet deposit\b/i, /\b(?:non-?)?refund\w*\b|\breturn\w*\b/i], read: REFUND },
  { name: 'Deposit due', about: [/\bdeposit\b[^.]*\bdue\b|\bpa(?:y|ys|id)\b[^.]*\bdeposit\b/i], not: /\bbefore (?:tenant|paying)\b|\bwithin\b|\breceiv|\breturn/i, read: oneOf(
    ['start', 'By the start date', /\bstart date\b|\bmov(?:e|es|ing)[- ]in\b/i],
    ['signing', 'At signing', /\bsign(?:s|ing|ed|ature)?\b/i],
  ) },
  { name: 'Forwarding address', about: [/\bforwarding address\b/i], not: /\bdeposit\b|\breturn\b|\brest\b/i, read: time },
  can('Deposit used as rent', 'deposit (?:in place of|as|for|toward|to pay) (?:a |the |any )?(?:last |final )?(?:month[’\']?s? )?rent(?: payment)?'),

  notice('landlord', 'Landlord’s notice to end'),
  notice('tenant', 'Tenant’s notice to end'),
  { name: 'Renewal notice', field: 'nonrenewal_notice_days', phrase: days, about: [/\bnotice\b/i, /\b(?:renew\w*|end date|end of the (?:fixed )?term|to stop that)\b/i], not: /\bearly\b|\bpaying\b|\bend this lease before\b|\brent\b/i, read: time },

  { name: 'Notice before entry', about: [/\b(?:enter|enters|entry|entering|access|inspect\w*|visits?|comes? in)\b/i, /\bnotice\b/i], not: /\blegal\b|\bcourt\b/i, read: (text) => {
    const found = time(text);
    if (!found.size && /\bwithout (?:any )?notice\b/i.test(text) && !/\bemergenc|\blaw\b|\bcourt|\babandon/i.test(text)) found.set('0h', 'No notice');
    return found;
  } },
  { name: 'Occupancy limit', about: [/\b(?:occup\w+|live|reside)\b/i, /\b(?:maximum|no more than|up to|limit\w*|at most)\b/i], read: (text) => new Map([...text.matchAll(new RegExp(`(${NUMBER}) (?:people|persons|occupants|adults|residents)\\b`, 'gi'))].map(([words, amount]) => [toNumber(amount), words])) },
  { name: 'Guest stays', about: [/\b(?:guests?|visitors?)\b/i, /\b(?:stays?|visits?|overnight)\b/i], read: stay },
  { name: 'Move-in report', about: [/\b(?:report|return|note|list|dispute|complete|submit)\w*\b/i, /\bmov(?:e|es|ed|ing)[- ]?in\b|\bstart date\b/i], near: /\b(?:checklist|condition|inventory|inspection)\b/i, not: /\bdeposit\b/i, read: time },
  { name: 'Quiet hours', about: [/\bquiet hours?\b|\bnoise\b/i], read: hours },
  { name: 'Smoke-free distance', about: [/\b(?:smok\w+|vap\w+)\b/i], read: distance },
  { name: 'Grill distance', about: [/\b(?:grills?|fire pits?|open flames?|barbecues?)\b/i], read: distance },
  { name: 'Insurance coverage', about: [/\b(?:renter[’']?s?[’']?|liability)(?= ).*\b(?:insurance|coverage|policy)\b/i], read: money('liability_coverage') },
  { name: 'Renters insurance', about: [/\brenter[’']?s?[’']? insurance\b/i], not: /\bdoes not cover\b/i, read: oneOf(
    ['optional', 'Optional', /\b(?:not required|optional|recommend\w*|encourage\w*|should|need not)\b/i],
    ['required', 'Required', /\b(?:must|will|shall|required)\b/i],
  ) },
  { name: 'Shared responsibility', about: [/\beach\b|\bjointly\b|\bonly for\b/i, /\b(?:responsible|liable|owes?|pays?)\b/i], read: oneOf(
    ['share', 'Own share only', /\bonly\b[^.]*\b(?:their|his or her|his|her|its)\b (?:own )?(?:share|portion|part)\b/i],
    ['full', 'Full rent', /\b(?:full rent|entire rent|all of the rent|jointly|every obligation)\b/i],
  ) },
  { name: 'Attorney fees', about: [/\battorneys?[’']?s?[’']? fees\b/i], read: oneOf(
    ['own', 'Each pays their own', /\b(?:each|both)\b.*\bown\b/i],
    ['winner', 'Winning party recovers', /\b(?:winning|prevailing|wins)\b/i],
    ['tenant', 'Tenant pays', new RegExp(`\\b(?:${TENANT})\\b (?:will|must|shall|agrees? to) pay`, 'i')],
  ) },
  { name: 'Assistance animals', about: [/\b(?:assistance|service|support) animals?\b/i], read: oneOf(
    ['no', 'Not allowed', /\bno\b[^.]*\b(?:assistance|service|support) animals?\b|\b(?:assistance|service|support) animals?\b[^.]*\b(?:not allowed|prohibited|not permitted)\b/i],
    ['yes', 'Allowed', /\b(?:not (?:a )?pets?|accommodat\w+|allowed)\b/i],
  ) },
  { name: 'Flood zone', about: [/\bflood (?:hazard )?(?:area|zone)\b|\bfloodplain\b/i, /\b(?:is|are) /i], not: /\bwhether\b|\bif\b|\bmay be\b/i, read: oneOf(
    ['no', 'Not in a flood zone', /\b(?:not|outside)\b[^.]*\bflood/i],
    ['yes', 'In a flood zone', /\bin (?:a|an|the)\b[^.]*\bflood/i],
  ) },
  { name: 'Rent limits', about: [/\brent limits?\b|\blimits? the amount (?:your|the) rent\b|\brent (?:control|stabiliz\w+|cap)\b/i], read: oneOf(
    ['exempt', 'Exempt', /\bnot subject to\b|\bexempt\b|\bdo(?:es)? not apply\b/i],
    ['covered', 'Covered', /\blimits? the amount\b|\bsubject to\b|\bappl(?:y|ies)\b/i],
  ) },
  { name: 'Governing law', about: [new RegExp(`\\b(?:${STATES}) law\\b|\\blaws? of (?:the )?(?:state of )?(?:${STATES})\\b`, 'i')], read: (text) => new Map(
    [...text.matchAll(new RegExp(`\\b(${STATES}) law\\b|\\blaws? of (?:the )?(?:state of )?(${STATES})\\b`, 'gi'))].map(([, first, second]) => [(first ?? second).toLowerCase(), first ?? second]),
  ) },

  can('Pets', 'pets?|dogs?|cats?|animals?', /\b(?:assistance|service|support) animals?\b|\bpet (?:deposit|rent|fee|waste)\b|\bcaused\b/i),
  can('Smoking', 'smok(?:e|ing)|vap(?:e|ing)', /\balarms?\b|\bdetectors?\b/i),
  can('Subletting', 'sublet(?:s|ting)?|subleas(?:e|es|ing)|short-term rentals?|airbnb'),
  can('Grills', 'grills?|fire pits?|barbecues?'),
  can('Changes to the home', 'paint(?:ing)?|alterations?|remodel(?:ing)?', /\blead\b|\bnail\b/i),
  can('Running a business', 'business', /\bbusiness days?\b/i),
  can('Parking on the street', 'street parking|park on the street'),

  { name: 'Utilities paid by Landlord', about: [UTILITY, PAYS], not: NOT_UTILITY, read: oneOf(
    ['none', 'Tenant pays all', new RegExp(`\\b(?:${TENANT})\\b[^.]*\\b${EVERY}|\\b${EVERY}[^.]*\\bby (?:the )?(?:${TENANT})\\b`, 'i')],
    ['some', 'Landlord pays some', new RegExp(`\\{\\{landlord_paid_utilities\\}\\}|\\b(?:${LANDLORD}) (?:will |must |shall )?(?:pays?|covers?|provides?|is responsible) `, 'i')],
  ) },
  { name: 'Utilities paid by Tenant', about: [UTILITY, PAYS], not: NOT_UTILITY, read: oneOf(
    ['none', 'Landlord pays all', new RegExp(`\\b(?:${LANDLORD})\\b[^.]*\\b${EVERY}|\\b${EVERY}[^.]*(?:\\bby (?:the )?(?:${LANDLORD})\\b|\\bincluded\\b)|\\butilities are included\\b`, 'i')],
    ['some', 'Tenant pays some', new RegExp(`\\{\\{tenant_paid_utilities\\}\\}|\\b(?:${TENANT}) (?:will |must |shall )?(?:pays?|covers?|is responsible) `, 'i')],
  ) },
  ...(['Electricity', 'Gas', 'Water', 'Sewer', 'Trash', 'Internet'] as const).map((name): Subject => ({
    name,
    about: [UTILITIES[name], PAYS],
    not: NOT_UTILITY,
    read: party(UTILITIES[name]),
  })),
  task('Lawn care', /\bmow\w*\b|\blawn (?:care|service|mowing|maintenance)\b|\b(?:cut|water|maintain|care for|look after) the (?:lawn|grass|yard)\b/i),
  task('Snow removal', /\bsnow\b/i),
  task('Alarm batteries', /\bbatter(?:y|ies)\b/i),
  task('Air filters', /\bfilters?\b/i),
  task('Pest control', /\b(?:pest control|extermination|exterminator)\b/i),
  { name: 'Repairs', about: [/\b(?:make|makes|handle|handles|pays? for|paid|responsible for)\b[^.]{0,40}\brepairs?\b/i], not: /\bdamage\b|\bcaused\b|\breport\w*\b|\brequest\w*\b|\bminor\b|\bup to\b|\bentry\b|\benter\b|\birrigation\b/i, read: party(/\brepairs?\b/i) },
];
