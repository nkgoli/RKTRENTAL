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

type Notice = {
  name: string;
  /** Their home. */
  place: string;
  /** The app's address, for somebody who can sign in there; null for somebody who can't. */
  origin: string | null;
  from: string;
};

/** What every one of these ends with. */
const ending = ({ name, origin, from }: Notice, label: string, path: string) => ({
  name,
  from,
  ...(origin && {
    action: { label, url: `${origin}${path}` },
    footer: 'To stop these emails, turn off Email notices in your account menu.',
  }),
});
const dayText = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
const dateText = (date: Date) =>
  date.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });

/** Rent that is due soon. */
export const rentDueMail = ({
  due,
  amount,
  more,
  fee,
  ...notice
}: Notice & {
  due: Date;
  amount: string;
  /** Something besides the rent is due that day, like a deposit. */
  more: boolean;
  /** What is added once it is late. */
  fee?: { amount: string; after: Date };
}): MailContent => ({
  subject: `Rent for ${notice.place} is due ${dayText(due)}`,
  heading: `Rent is due ${dayText(due)}`,
  text: [
    `Your ${due.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })} rent ${more ? 'and other charges are' : 'is'} due on ${dayText(due)}.`,
  ],
  facts: [
    { label: 'Home', value: notice.place },
    { label: 'To pay', value: amount },
    { label: 'Due', value: dateText(due) },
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

/** A new lease for those whose lease ends. */
export const offerMail = ({
  manager,
  rent,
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
    { label: 'Starts', value: dateText(starts) },
    { label: 'Ends', value: dateText(ends) },
  ],
  ...(origin && { action: { label: 'See the offer', url: `${origin}/home#offer` } }),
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
