/** What is left once two entries of one person have become one. Safe in the browser. */

export type EntryDetails = {
  name: string;
  email: string | null;
  phone: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelationship: string | null;
};

const digits = (phone: string | null) => (phone ?? '').replace(/\D/g, '').slice(-10);
const plain = (text: string | null) => (text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** They go by the entry that was chosen. What that one lacks comes from the other. */
export function mergedDetails(into: EntryDetails, from: EntryDetails): EntryDetails {
  const contact = into.emergencyContactName || into.emergencyContactPhone ? into : from;
  return {
    name: into.name,
    email: into.email || from.email,
    phone: into.phone || from.phone,
    emergencyContactName: contact.emergencyContactName,
    emergencyContactPhone: contact.emergencyContactPhone,
    emergencyContactRelationship: contact.emergencyContactRelationship,
  };
}

/** What the other entry said besides, in the words of a note: "Kim Li · kim.li@example.com". */
export function leftOver(merged: EntryDetails, from: EntryDetails): string {
  const contact = [
    from.emergencyContactName,
    from.emergencyContactRelationship,
    from.emergencyContactPhone,
  ].filter(Boolean);
  const isKept =
    plain(from.emergencyContactName) === plain(merged.emergencyContactName) &&
    digits(from.emergencyContactPhone) === digits(merged.emergencyContactPhone);
  return [
    from.name,
    plain(from.email) !== plain(merged.email) && from.email,
    digits(from.phone) !== digits(merged.phone) && from.phone,
    contact.length > 0 && !isKept && `Emergency contact: ${contact.join(', ')}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

type Known = Pick<EntryDetails, 'name' | 'email' | 'phone'>;
/** Whether two entries look like one person. */
export const looksLike = (one: Known, other: Known): boolean =>
  plain(one.name) === plain(other.name) ||
  (Boolean(one.email) && plain(one.email) === plain(other.email)) ||
  (digits(one.phone).length >= 7 && digits(one.phone) === digits(other.phone));

type Account = { id: string; passwordHash: string | null };
/** They sign in the way the chosen entry does, or as the other one did if that never had a login. */
export function mergedLogin<User extends Account>(
  into: User | null,
  from: User | null,
): User | null {
  return [into, from].find((user) => user?.passwordHash) ?? into ?? from;
}

/** What a lease that was sent to somebody says about them. */
type Signer = Pick<EntryDetails, 'name' | 'email'> & { user: Account | null };
/** Whether what waits for their signature says something else about them once they are one. */
export function signsAnew(
  into: Signer & { waits: boolean },
  from: Signer & { waits: boolean },
): boolean {
  const user = mergedLogin(into.user, from.user);
  const email = plain(into.email || from.email);
  return [into, from].some(
    (one) =>
      one.waits &&
      (one.name !== into.name || plain(one.email) !== email || one.user?.id !== user?.id),
  );
}
