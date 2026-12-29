import { accessText, type Access } from '@/lib/auth/areas';
import type { MailContent } from './layout';

/** What the app's emails say. */

type Sender = {
  /** The manager who sends it. */
  manager: string;
  /** Their company, as it is known in the app. */
  from: string;
};

/** To a manager who wants to see that emails arrive. */
export const testMail = ({
  name,
  url,
  from,
}: Pick<Sender, 'from'> & { name: string; url: string }): MailContent => ({
  subject: 'Test email from RocketRental',
  heading: 'Your email works',
  name,
  text: ['Invites and leases will arrive just like this one.'],
  action: { label: 'Open RocketRental', url },
  from,
});

/**
 * To somebody who asked for an account of their own. Nobody knows yet that it was them, so nothing
 * they typed is in it: with a form like that, others could write to whomever they like.
 */
export const signUpMail = ({ url }: { url: string }): MailContent => ({
  subject: 'Finish creating your account',
  heading: 'Finish creating your account',
  text: ['Confirm your email, and you’re in.'],
  action: { label: 'Continue', url, private: true },
  note: 'This link is only for you. It works once, for 24 hours. If you didn’t ask for an account, ignore this email.',
  from: 'RocketRental',
});

/** To somebody who asked for one although they have one. */
export const haveAccountMail = ({ url }: { url: string }): MailContent => ({
  subject: 'You already have an account',
  heading: 'You already have an account',
  text: ['Sign in with this email. If you forgot your password, choose a new one there.'],
  action: { label: 'Sign in', url },
  note: 'If you didn’t ask for an account, ignore this email.',
  from: 'RocketRental',
});

/**
 * To the email somebody wants to sign in with from now on. Whether it is theirs is what the code will
 * show, so there is nothing of them in it.
 */
export const emailCodeMail = ({ code }: { code: string }): MailContent => ({
  subject: 'Confirm your new email',
  heading: 'Confirm your new email',
  text: ['Enter this code in RocketRental, and you sign in with this email from now on.'],
  code,
  note: 'It works for 15 minutes. If you didn’t ask for it, ignore this email.',
  from: 'RocketRental',
});

/** To the email they signed in with until now. */
export const emailChangedMail = ({
  name,
  email,
  url,
}: {
  name: string;
  email: string;
  /** Takes it back. Whoever has the link gets in with it. */
  url?: string;
}): MailContent => ({
  subject: 'Your email was changed',
  heading: 'Your email was changed',
  name,
  text: [`You sign in to RocketRental with ${email} from now on.`],
  action: url ? { label: 'Take back my email', url, private: true } : undefined,
  note: `If this wasn’t you, ${
    url
      ? 'take it back and choose a new password. The link works once, for 7 days.'
      : 'somebody else knows your password.'
  }`,
  from: 'RocketRental',
});

export const passwordChangedMail = ({ name, url }: { name: string; url: string }): MailContent => ({
  subject: 'Your password was changed',
  heading: 'Your password was changed',
  name,
  text: ['Sign in to RocketRental with your new password from now on.'],
  action: { label: 'Reset password', url },
  note: 'If this wasn’t you, reset it right away.',
  from: 'RocketRental',
});

const ONLY_YOU = 'This link is only for you. It works once, for 7 days.';

/** A login for a tenant, on its own. */
export const inviteMail = ({
  name,
  place,
  url,
  manager,
  from,
}: Sender & {
  name: string;
  /** Their home, once they have one. */
  place: string | null;
  url: string;
}): MailContent => ({
  subject: `Your login for ${place ?? from}`,
  heading: 'Set up your login',
  name,
  text: [
    `${manager} invited you to RocketRental, to pay rent, read your lease and report repairs.`,
  ],
  facts: place ? [{ label: 'Home', value: place }] : [],
  action: { label: 'Choose a password', url, private: true },
  note: ONLY_YOU,
  from,
});

/** A login for somebody who owns property and signs its leases. */
export const ownerInviteMail = ({
  name,
  homes,
  url,
  manager,
  from,
}: Sender & { name: string; homes: string[]; url: string }): MailContent => {
  const one = homes.length === 1;
  const more = homes.length - 3;
  return {
    subject: `Your login for ${one ? homes[0] : from}`,
    heading: 'Set up your login',
    name,
    text: [
      `${manager} invited you to RocketRental, to read and sign the leases for your ${one ? 'property' : 'properties'}.`,
    ],
    facts: homes.length
      ? [
          {
            label: one ? 'Property' : 'Properties',
            value: homes.slice(0, 3).join(', ') + (more > 0 ? ` and ${more} more` : ''),
          },
        ]
      : [],
    action: { label: 'Choose a password', url, private: true },
    note: ONLY_YOU,
    from,
  };
};

/** A login for somebody who helps a landlord, or runs the company with them. */
export const teamInviteMail = ({
  name,
  access,
  url,
  manager,
  from,
}: Sender & { name: string; access: Access; url: string }): MailContent => ({
  subject: `Your login for ${from}`,
  heading: 'Set up your login',
  name,
  text: [`${manager} invited you to RocketRental, to help with their rentals.`],
  facts: [{ label: 'Access', value: accessText(access) }],
  action: { label: 'Choose a password', url, private: true },
  note: ONLY_YOU,
  from,
});

type LeaseFacts = {
  place: string;
  term: string;
  /** Who lives there. Tenants need no telling. */
  tenants: string;
};
const facts = ({ place, term, tenants }: LeaseFacts, yours: boolean) => [
  { label: 'Home', value: place },
  ...(yours ? [] : [{ label: 'Tenant', value: tenants }]),
  { label: 'Term', value: term },
];

/** A lease somebody has to sign. */
export function signMail({
  name,
  signsFor,
  kind,
  opensLogin,
  email,
  url,
  manager,
  from,
  ...lease
}: Sender &
  LeaseFacts & {
    name: string;
    /** The landlord this person signs for; null for a tenant. */
    signsFor: string | null;
    kind: 'first' | 'updated' | 'reminder';
    /** They choose a password on the way: this is their first time here. */
    opensLogin: boolean;
    email: string;
    url: string;
  }): MailContent {
  const yours = signsFor === null;
  const [whose, a] = yours ? ['Your', 'your'] : ['The', 'a'];
  const forWhom = signsFor && signsFor !== name ? ` for ${signsFor}` : '';
  return {
    subject: {
      first: `${whose} lease for ${lease.place} is ready to sign`,
      updated: `${whose} updated lease for ${lease.place} is ready to sign`,
      reminder: `Reminder: ${whose.toLowerCase()} lease for ${lease.place} is ready to sign`,
    }[kind],
    heading: {
      first: `${yours ? 'Your' : 'A'} lease is ready to sign`,
      updated: `${yours ? 'Your' : 'An'} updated lease is ready to sign`,
      reminder: `${yours ? 'Your' : 'A'} lease is waiting for you`,
    }[kind],
    name,
    text: [
      {
        first: `${manager} sent you ${a} lease. Read it and sign it${forWhom} online.`,
        updated: `${manager} changed ${yours ? 'your' : 'this'} lease. This version replaces the one before. Read it and sign it${forWhom} online.`,
        reminder: `${yours ? 'Your' : 'This'} lease still needs your signature${forWhom}.`,
      }[kind],
    ],
    facts: facts(lease, yours),
    action: { label: 'Review and sign', url, private: opensLogin },
    note: opensLogin ? `You’ll choose a password first. ${ONLY_YOU}` : `Sign in with ${email}.`,
    from,
  };
}

/** Everybody signed. */
export const signedMail = ({
  name,
  yours,
  url,
  from,
  ...lease
}: Pick<Sender, 'from'> &
  LeaseFacts & {
    name: string;
    /** A tenant's own lease. */
    yours: boolean;
    url: string;
  }): MailContent => ({
  subject: `${yours ? 'Your' : 'The'} lease for ${lease.place} is signed`,
  heading: 'Everyone has signed',
  name,
  text: [`${yours ? 'Your' : 'This'} lease is complete.`],
  facts: facts(lease, yours),
  action: { label: 'View the signed lease', url },
  from,
});

// ------------------------------------------------------------------- to tenants, by themselves

type Reader = {
  name: string;
  /** The app's address, for somebody who can sign in there; null for somebody who can't. */
  origin: string | null;
  from: string;
};
type Notice = Reader & {
  /** Their home. */
  place: string;
};

/** Who it is from and for, and the one thing to do. */
const button = ({ name, origin, from }: Reader, label: string, path: string) => ({
  name,
  from,
  ...(origin && { action: { label, url: `${origin}${path}` } }),
});
/** Without a login, the email is all they have. */
const BY_EMAIL = 'To answer, reply to this email.';
/** What most of these end with. */
const ending = (notice: Reader, label: string, path: string) => ({
  ...button(notice, label, path),
  ...(notice.origin && {
    footer: 'To stop these emails, turn off Email notices in your account menu.',
  }),
});
const monthText = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
const dayText = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
const dateText = (date: Date) =>
  date.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });

type Applying = {
  /** The home they are for. */
  home: string;
  /** The landlord. */
  from: string;
};

/** What somebody wrote, to whoever hasn't read it in the app by then. */
export const messageMail = ({
  by,
  home,
  everyoneAt,
  text,
  files,
  path,
  ...notice
}: Reader & {
  by: string;
  /** For the landlord: where they live. */
  home?: string | null;
  /** The building, where it went to every home of it. */
  everyoneAt?: string | null;
  text: string[];
  /** What came with it: "2 photos, Lease.pdf". */
  files: string;
  path: string;
}): MailContent => ({
  subject: `Message from ${by}${home ? `, ${home}` : ''}`,
  heading: `Message from ${by}`,
  text,
  facts: [
    ...(home ? [{ label: 'Home', value: home }] : []),
    ...(everyoneAt ? [{ label: 'To', value: `Everyone at ${everyoneAt}` }] : []),
    ...(files ? [{ label: 'Files', value: files }] : []),
  ],
  ...ending(notice, 'Reply', path),
  ...(!notice.origin && { note: BY_EMAIL }),
});

export type RuleMail = {
  /** Theirs from now on, or since before they came; it says something else now, or no longer counts. */
  what: 'new' | 'here' | 'changed' | 'removed';
  title: string;
  text: string[];
  startsOn: Date;
  /** "All homes", a building or their home. */
  where?: string;
  /** What they are called. */
  files: string[];
  path: string;
};
const RULE_WORDS: Record<RuleMail['what'], string> = {
  new: 'New house rule',
  here: 'House rule',
  changed: 'House rule changed',
  removed: 'House rule removed',
};

/** To a tenant, what a house rule says. */
export function ruleMail({
  what,
  title,
  text,
  startsOn,
  where,
  files,
  path,
  ...notice
}: Reader & RuleMail): MailContent {
  const heading = `${RULE_WORDS[what]}: ${title}`;
  if (what === 'removed')
    return {
      subject: heading,
      heading,
      text: ['This rule no longer applies.'],
      ...ending(notice, 'View lease', path),
    };
  return {
    subject: heading,
    heading,
    text,
    facts: [
      ...(where ? [{ label: 'Applies to', value: where }] : []),
      { label: 'From', value: dateText(startsOn) },
      ...(files.length
        ? [{ label: files.length > 1 ? 'Files' : 'File', value: files.join(', ') }]
        : []),
    ],
    ...ending(notice, 'Read rule', path),
    ...(!notice.origin &&
      files.length > 0 && {
        note: `To get the ${files.length > 1 ? 'files' : 'file'}, reply to this email.`,
      }),
  };
}

/**
 * The link to apply for a home. Somebody who asked for it on the home's page gets no name in it:
 * nobody knows yet that it was them, and with a form like that others could write to whomever they
 * like.
 */
export const applyMail = ({
  home,
  url,
  until,
  invited,
  from,
}: Applying & {
  url: string;
  until: Date;
  /** Their name, when the landlord invites them. */
  invited?: string;
}): MailContent => ({
  subject: `Apply for ${home}`,
  heading: `Apply for ${home}`,
  name: invited,
  text: [
    invited
      ? `You’re invited to apply for ${home}. It takes a few minutes.`
      : 'Here is the link you asked for. It takes a few minutes.',
  ],
  action: { label: 'Start application', url, private: true },
  note: `This link is only for you. It works until ${dateText(until)}. Applying starts no screening. ${
    invited
      ? 'If you didn’t expect this, contact the property manager.'
      : 'If you didn’t ask for it, ignore this email.'
  }`,
  from,
});

/** To somebody who asked for that link although they have applied. */
export const appliedMail = ({ home, on, from }: Applying & { on: Date }): MailContent => ({
  subject: `You applied for ${home}`,
  heading: 'You have applied already',
  text: [`Your application for ${home} arrived on ${dateText(on)}.`],
  note: 'If this wasn’t you, ignore this email.',
  from,
});

/** To the landlord: somebody who saw a listing wants to know something. An answer goes to them. */
export const questionMail = ({
  who,
  text,
  email,
  phone,
  home,
  url,
}: {
  who: string;
  text: string;
  email: string;
  phone: string | null;
  home: string;
  url: string;
}): MailContent => ({
  subject: `Question about ${home}`,
  heading: `${who} asks about ${home}`,
  text: text.split(/\n+/),
  facts: [{ label: 'Email', value: email }, ...(phone ? [{ label: 'Phone', value: phone }] : [])],
  action: { label: 'Open', url },
  note: `Reply to this email to answer ${who}.`,
  from: 'RocketRental',
});

/** To the landlord: somebody has applied. */
export const applicationMail = ({
  who,
  home,
  url,
}: {
  who: string;
  home: string;
  url: string;
}): MailContent => ({
  subject: `New application for ${home}`,
  heading: 'New application',
  text: [`${who} applied for ${home}.`],
  action: { label: 'Review', url },
  from: 'RocketRental',
});

/** Rent that is due soon. */
export const rentDueMail = ({
  due,
  by = due,
  amount,
  more,
  autopay,
  fee,
  ...notice
}: Notice & {
  due: Date;
  /** The day it can be paid by, where they have more time. */
  by?: Date;
  amount: string;
  /** Something besides the rent is due that day, like a deposit. */
  more: boolean;
  /** What somebody they live with pays of it by autopay. The amount is without it. */
  autopay?: string;
  /** What is added once it is late. */
  fee?: { amount: string; after: Date };
}): MailContent => ({
  subject: `Rent for ${notice.place} is due ${dayText(by)}`,
  heading: `Rent is due ${dayText(by)}`,
  text: [
    `Your ${monthText(due)} rent ${more ? 'and other charges are' : 'is'} due on ${dayText(by)}.${autopay ? ` Autopay pays ${autopay} of it.` : ''}`,
  ],
  facts: [
    { label: 'Home', value: notice.place },
    { label: 'To pay', value: amount },
    { label: 'Due', value: dateText(by) },
    ...(fee ? [{ label: 'Late fee', value: `${fee.amount} after ${dateText(fee.after)}` }] : []),
  ],
  note: 'Already paid? You can ignore this email.',
  mark: 'soon',
  ...ending(notice, 'Pay rent', '/pay'),
});

const including = (fee: string | undefined, more: boolean) => {
  if (fee) return `, including the late fee of ${fee}${more ? ' and earlier charges' : ''}`;
  return more ? ', including earlier charges and fees' : '';
};

/** Rent that was not paid in time. */
export const rentLateMail = ({
  due,
  amount,
  more,
  fee,
  ...notice
}: Notice & {
  due: Date;
  /** Everything that is overdue. */
  amount: string;
  /** Something besides this rent and its late fee is part of it. */
  more: boolean;
  /** The late fee for it, which is part of the amount. */
  fee?: string;
}): MailContent => ({
  subject: `Rent for ${notice.place} is late`,
  heading: 'Your rent is late',
  text: [`It was due on ${dayText(due)}, and ${amount} is unpaid${including(fee, more)}.`],
  facts: [
    { label: 'Home', value: notice.place },
    { label: 'Unpaid', value: amount },
    { label: 'Due', value: dateText(due) },
  ],
  note: 'Already paid? Reply to this email.',
  mark: 'late',
  ...ending(notice, 'Pay rent', '/pay'),
});

type RepairStatus = 'NEW' | 'ASSIGNED' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
/** In the words of the tenant's own repairs page. */
const REPAIRS: Record<RepairStatus, { is: string; heading: string; text: string }> = {
  NEW: {
    is: 'open again',
    heading: 'Your repair is open again',
    text: 'It still has to be scheduled.',
  },
  ASSIGNED: {
    is: 'scheduled',
    heading: 'Your repair is scheduled',
    text: 'Someone will take care of it.',
  },
  IN_PROGRESS: {
    is: 'in progress',
    heading: 'Your repair is in progress',
    text: 'Work on it has started.',
  },
  DONE: {
    is: 'done',
    heading: 'Your repair is done',
    text: 'If something still isn’t right, reply to this email.',
  },
  CANCELLED: {
    is: 'cancelled',
    heading: 'Your repair was cancelled',
    text: 'If you still need it, reply to this email.',
  },
};

/** A repair that moved on. */
export function repairMail({
  requestId,
  title,
  status,
  vendor,
  ...notice
}: Notice & {
  requestId: string;
  title: string;
  status: RepairStatus;
  vendor: string | null;
}): MailContent {
  const { is, heading, text } = REPAIRS[status];
  const doing = status === 'ASSIGNED' || status === 'IN_PROGRESS' ? vendor : null;
  return {
    subject: `Repair ${is}: ${title}`,
    heading,
    text: [doing && status === 'ASSIGNED' ? `${doing} will take care of it.` : text],
    facts: [
      { label: 'Repair', value: title },
      { label: 'Home', value: notice.place },
      ...(doing ? [{ label: 'Vendor', value: doing }] : []),
    ],
    mark: 'fix',
    ...ending(notice, 'View repair', `/repairs#request-${requestId}`),
  };
}

type RepairNews = Reader & {
  title: string;
  home: string;
  /** Who wrote it. */
  by: string;
  text: string[];
  path: string;
};

/** To whoever does repairs: a tenant has reported one. */
export const newRepairMail = ({
  title,
  home,
  by,
  text,
  urgent,
  category,
  where,
  priority,
  entry,
  photos,
  path,
  ...notice
}: RepairNews & {
  urgent: boolean;
  category: string | null;
  where: string | null;
  priority: string;
  /** Whether somebody may come in without them. */
  entry: string | null;
  photos: number;
}): MailContent => ({
  subject: `${urgent ? 'Urgent' : 'New'} repair: ${title}, ${home}`,
  heading: urgent ? 'Urgent repair' : 'New repair',
  text,
  facts: [
    { label: 'Home', value: home },
    { label: 'From', value: by },
    ...(where ? [{ label: 'Room', value: where }] : []),
    ...(category ? [{ label: 'Type', value: category }] : []),
    { label: 'Priority', value: priority },
    ...(entry ? [{ label: 'Entry', value: entry }] : []),
    ...(photos ? [{ label: 'Photos', value: `${photos}` }] : []),
  ],
  mark: urgent ? 'late' : 'fix',
  ...ending(notice, 'View repair', path),
});

/** What the other side wrote about a repair. */
export const repairCommentMail = ({
  title,
  home,
  by,
  text,
  path,
  ...notice
}: RepairNews): MailContent => ({
  subject: `Comment from ${by}: ${title}`,
  heading: `Comment from ${by}`,
  text,
  facts: [
    { label: 'Repair', value: title },
    { label: 'Home', value: home },
  ],
  mark: 'fix',
  ...ending(notice, 'Reply', path),
  ...(!notice.origin && { note: BY_EMAIL }),
});

/**
 * To the other side, once somebody has said that the photos and notes of a home are right, and to the
 * tenants when a manager wrote down that they signed them on paper.
 */
export function conditionMail({
  who,
  at,
  amount,
  both,
  paper,
  landlord,
  path,
  ...notice
}: Notice & {
  who: string;
  /** "Move-in" or "Move-out". */
  at: string;
  /** "12 photos, 3 notes". */
  amount: string;
  /** Everybody has said so by now. */
  both: boolean;
  paper?: { names: string; on: Date };
  /** The reader is the landlord. */
  landlord: boolean;
  path: string;
}): MailContent {
  const [heading, text] = paper
    ? [
        `${at} condition signed on paper`,
        `${who} wrote down that ${paper.names} signed it on ${dateText(paper.on)}. If something is missing, you can still add it.`,
      ]
    : both
      ? [
          `${at} condition confirmed`,
          `${who} confirmed it, too. The photos and notes can’t change any more.`,
        ]
      : [
          `Check the ${at.toLowerCase()} condition`,
          `${who} confirmed it. Look at the photos and notes, add what is missing, and confirm it as well.`,
        ];
  return {
    subject: `${at} condition of ${notice.place}`,
    heading,
    text: [text],
    facts: [
      { label: 'Home', value: notice.place },
      { label: at, value: amount },
    ],
    mark: both || paper ? 'paid' : 'soon',
    ...(landlord ? button : ending)(notice, both || paper ? 'View' : 'Review', path),
  };
}

/** What became of their deposit. Some read nothing else of it, so every line is in here. */
export function depositMail({
  back,
  short,
  lines,
  paid,
  said,
  words,
  path,
  ...notice
}: Notice & {
  /** What goes back to them, or what they still owe. Neither where one made up for the other. */
  back: string | null;
  short: string | null;
  /** What was held and what came off it. */
  lines: { label: string; value: string }[];
  /** "Check 1042, January 4, 2027" */
  paid: string | null;
  /** A few words of the landlord's own. */
  said: string | null;
  /** What the law wants them to read. */
  words: string | null;
  path: string;
}): MailContent {
  return {
    subject: `Deposit statement for ${notice.place}`,
    heading: 'Your deposit statement',
    text: [
      back
        ? `${notice.from} returned ${back} to you.`
        : short
          ? `Your deposit didn’t cover everything: ${short} is still owed.`
          : 'Your deposit is settled. Nothing more is owed on either side.',
      ...(said?.split('\n') ?? []),
      ...(words ? [words] : []),
    ],
    facts: [
      { label: 'Home', value: notice.place },
      ...lines,
      ...(back ? [{ label: 'Returned', value: back }] : []),
      ...(paid ? [{ label: 'Paid', value: paid }] : []),
      ...(short ? [{ label: 'Still owed', value: short }] : []),
    ],
    mark: back ? 'paid' : short ? 'late' : 'soon',
    ...ending(notice, 'View statement', path),
  };
}

/** To the landlord, while there is still time to return a deposit. */
export const depositDueMail = ({
  tenants,
  held,
  due,
  path,
  ...notice
}: Notice & {
  tenants: string;
  /** All that is held of their money. */
  held: string;
  due: Date;
  path: string;
}): MailContent => ({
  subject: `Deposit due back by ${dayText(due)}: ${notice.place}`,
  heading: `Return the deposit by ${dayText(due)}`,
  text: ['Send the deposit statement, with anything you take off it.'],
  facts: [
    { label: 'Home', value: notice.place },
    { label: 'Tenant', value: tenants },
    { label: 'Held', value: held },
  ],
  mark: 'soon',
  ...button(notice, 'Open statement', path),
});

/** A new lease for those whose lease ends. */
export const offerMail = ({
  manager,
  rent,
  extras,
  starts,
  ends,
  again,
  name,
  place,
  origin,
  from,
}: Notice &
  Pick<Sender, 'manager'> & {
    rent: string;
    /** What is charged with it each month, or taken off it. */
    extras: string;
    starts: Date;
    ends: Date;
    /** They have had it before and not said anything yet. */
    again: boolean;
  }): MailContent => ({
  subject: `${again ? 'Reminder: renew' : 'Renew'} your lease for ${place}`,
  heading: 'Renew your lease',
  name,
  text: [
    again
      ? `${manager} offered you a new lease and is waiting for your answer.`
      : `${manager} offers you a new lease.`,
    ...(origin ? [] : ['Reply to this email with your answer.']),
  ],
  facts: [
    { label: 'Home', value: place },
    { label: 'Rent', value: `${rent} a month` },
    ...(extras ? [{ label: 'Monthly charges', value: extras }] : []),
    { label: 'Starts', value: dateText(starts) },
    { label: 'Ends', value: dateText(ends) },
  ],
  ...(origin && { action: { label: 'See the offer', url: `${origin}/home#offer` } }),
  mark: 'ends',
  from,
});

/** The new lease somebody was offered is not to be had any more. */
export const offerWithdrawnMail = ({
  manager,
  rent,
  starts,
  ends,
  otherwise,
  name,
  place,
  from,
}: Omit<Parameters<typeof offerMail>[0], 'extras' | 'origin' | 'again'> & {
  /** What becomes of the lease they have, as a sentence. */
  otherwise: string;
}): MailContent => ({
  subject: `Offer withdrawn: new lease for ${place}`,
  heading: 'Offer withdrawn',
  name,
  text: [
    `${manager} has withdrawn the offer of this new lease. ${otherwise}`,
    'Reply to this email if you have any questions.',
  ],
  facts: [
    { label: 'Home', value: place },
    { label: 'Rent', value: `${rent} a month` },
    { label: 'Starts', value: dateText(starts) },
    { label: 'Ends', value: dateText(ends) },
  ],
  mark: 'ends',
  from,
});

/** A lease that is about to end. */
export const leaseEndMail = ({
  ends,
  continues,
  ...notice
}: Notice & {
  ends: Date;
  /** It says that it goes on by itself. */
  continues: boolean;
}): MailContent => ({
  subject: `Your lease for ${notice.place} ends ${dayText(ends)}`,
  heading: `Your lease ends ${dayText(ends)}`,
  text: [
    'Reply to this email if you want to renew or plan to move out.',
    ...(continues ? ['Without a new lease, it goes on month to month.'] : []),
  ],
  facts: [
    { label: 'Home', value: notice.place },
    { label: 'Ends', value: dateText(ends) },
  ],
  mark: 'ends',
  ...ending(notice, 'View lease', '/lease'),
});

// -------------------------------------------------- to a tenant, about the autopay they turned on

type Payment = {
  /** Without the card's fee, which comes on top. */
  amount: string;
  cardFee?: string;
  /** "Card ••••4242" */
  method: string;
};
const paidWith = ({ cardFee, method }: Omit<Payment, 'amount'>) => [
  ...(cardFee ? [{ label: 'Card fee', value: cardFee }] : []),
  { label: 'Paid with', value: method },
];
const NOT_YOU = 'If you didn’t do this, reply to this email.';

/** What they agreed to, to keep. */
export const autopayOnMail = ({
  agreement,
  changed,
  next,
  settings,
  ...notice
}: Notice & {
  agreement: string;
  /** It was on before, in another way. */
  changed: boolean;
  next: { on: Date; amount: string; cardFee?: string } | null;
  /** The page it is changed on. */
  settings: string;
}): MailContent => ({
  subject: `Autopay ${changed ? 'changed' : 'is on'} for ${notice.place}`,
  heading: changed ? 'Your autopay has changed' : 'Autopay is on',
  text: [agreement],
  facts: [
    { label: 'Home', value: notice.place },
    ...(next
      ? [
          { label: changed ? 'Next payment' : 'First payment', value: dateText(next.on) },
          { label: 'Rent', value: next.amount },
          ...(next.cardFee ? [{ label: 'Card fee', value: next.cardFee }] : []),
        ]
      : []),
  ],
  note: NOT_YOU,
  ...button(notice, 'See autopay', settings),
});

/** They turned it off, or their landlord did, or their lease has ended. */
export const autopayOffMail = ({
  ended,
  byLandlord,
  sent,
  ...notice
}: Notice & {
  ended: boolean;
  byLandlord: boolean;
  /** What it took before that, and has yet to arrive. */
  sent?: string;
}): MailContent => ({
  subject: `Autopay is off for ${notice.place}`,
  heading: 'Autopay is off',
  text: [
    [
      ended
        ? 'Your lease has ended, so nothing more is taken.'
        : `${byLandlord ? `${notice.from} turned it off. ` : ''}From now on, you pay your rent yourself.`,
      ...(sent ? [`A payment of ${sent} is still on its way.`] : []),
    ].join(' '),
  ],
  facts: [{ label: 'Home', value: notice.place }],
  ...(!notice.origin ? { note: BY_EMAIL } : !ended && !byLandlord && { note: NOT_YOU }),
  ...button(notice, 'See payments', '/pay'),
});

/** Rent it is going to pay in the next days. */
export const autopayDueMail = ({
  due,
  by = due,
  on,
  amount,
  cardFee,
  method,
  left,
  settings,
  ...notice
}: Notice &
  Payment & {
    due: Date;
    /** The day it can be paid by, where they have more time. */
    by?: Date;
    on: Date;
    /** What is due that day besides, for whoever pays it. */
    left?: string;
    settings: string;
  }): MailContent => ({
  subject: `Autopay pays ${amount} for ${notice.place} on ${dayText(on)}`,
  heading: `Autopay pays ${amount} on ${dayText(on)}`,
  text: [
    `It is for your ${monthText(due)} rent. ${left ? `${left} is left to pay.` : 'You don’t have to do anything.'}`,
  ],
  facts: [
    { label: 'Home', value: notice.place },
    ...paidWith({ cardFee, method }),
    ...(left ? [{ label: 'Left to pay', value: left }] : []),
    { label: 'Due', value: dateText(by) },
  ],
  mark: left ? 'soon' : 'way',
  ...(left ? ending(notice, 'Pay rent', '/pay') : ending(notice, 'See autopay', settings)),
});

/** Rent it has paid. From a bank, that takes some days. */
export const autopayPaidMail = ({
  due,
  amount,
  cardFee,
  method,
  arrived,
  left,
  ...notice
}: Notice &
  Payment & {
    due: Date;
    arrived: boolean;
    /** What is open of the rent, for whoever pays it. */
    left?: string;
  }): MailContent => ({
  subject: `Autopay ${arrived ? 'paid' : 'sent'} ${amount} for ${notice.place}`,
  heading: `Autopay ${arrived ? 'paid' : 'sent'} ${amount}`,
  text: [
    `It is for your ${monthText(due)} rent.${arrived ? '' : ' From a bank, it takes a few days to arrive.'}`,
  ],
  facts: [
    { label: 'Home', value: notice.place },
    ...paidWith({ cardFee, method }),
    ...(left ? [{ label: 'Left to pay', value: left }] : []),
  ],
  mark: arrived ? 'paid' : 'way',
  ...ending(notice, 'See payments', '/pay'),
});

/** Rent it couldn't get. */
export const autopayFailedMail = ({
  due,
  left,
  method,
  reason,
  ...notice
}: Notice & {
  due: Date;
  /** What is open of what it should have paid. */
  left: string;
  method: string;
  /** Why, where somebody said so: "Not enough money". */
  reason: string | null;
}): MailContent => ({
  subject: `Autopay didn’t go through for ${notice.place}`,
  heading: 'Autopay didn’t go through',
  text: [
    `Your ${monthText(due)} rent is still open. Autopay won’t try again for it, so please pay it yourself.`,
  ],
  facts: [
    { label: 'Home', value: notice.place },
    { label: 'To pay', value: left },
    { label: 'Due', value: dateText(due) },
    { label: 'Tried with', value: method },
    ...(reason ? [{ label: 'Reason', value: reason }] : []),
  ],
  mark: 'late',
  ...button(notice, 'Pay rent', '/pay'),
});

/** The rent is going to be more than they let it take. */
export const autopayMoreMail = ({
  due,
  rent,
  upTo,
  settings,
  ...notice
}: Notice & {
  /** When the first such rent is due. */
  due: Date;
  rent: string;
  upTo: string;
  settings: string;
}): MailContent => ({
  subject: `Your rent for ${notice.place} is going up`,
  heading: 'Your rent is going up',
  text: [
    `Autopay only pays the ${upTo} you agreed to. Confirm the new amount, and it pays all of it.`,
  ],
  facts: [
    { label: 'Home', value: notice.place },
    { label: 'New rent', value: `${rent} a month` },
    { label: 'Due', value: dateText(due) },
  ],
  mark: 'soon',
  ...button(notice, 'Confirm new amount', settings),
});
