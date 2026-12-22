import type { MailContent } from './layout';

/** What the emails about accounts and leases say. */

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
  hue: 'mint',
  from,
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
  hue: 'blue',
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
    hue: 'blue',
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
    hue: kind === 'reminder' ? 'sun' : 'grape',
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
  hue: 'mint',
  from,
});
