/** A picture that everybody can open, so that it shows in an email too. */
export type Logo = { href: string; width: number; height: number };

/** A company as others see it: on its letters and emails, and on the pages of its tenants. */
export type Company = {
  name: string;
  /** On as many lines as it was written. */
  address: string | null;
  phone: string | null;
  email: string | null;
  logo: Logo | null;
};

/** It says more about itself than what it is called. */
export const isKnown = ({ address, phone, email, logo }: Omit<Company, 'name'>): boolean =>
  Boolean(address || phone || email || logo);

/** The lines of an address, for one line: each with the comma that follows it. */
export const addressParts = (address: string): string[] =>
  address.split('\n').map((line, index, { length }) => {
    const words = line.replace(/[,\s]+$/, '');
    return index < length - 1 ? `${words},` : words;
  });
/** "2100 Barton Springs Road, Suite 14, Austin, TX 78704" */
export const oneLine = (address: string): string => addressParts(address).join(' ');

/** Whether two addresses are the same, wherever their lines break. */
export const isSamePlace = (one: string, other: string): boolean => {
  const plain = (address: string) =>
    address
      .toLowerCase()
      .replace(/[\s,.]+/g, ' ')
      .trim();
  return plain(one) === plain(other);
};

type Reach = Pick<Company, 'address' | 'phone' | 'email'>;
/** Where it is and how to reach it: a line each, in parts that stay together where it is narrow. */
export const contactParts = ({ address, phone, email }: Reach): string[][] => [
  ...(address ? [addressParts(address)] : []),
  ...(phone && email ? [[`${phone} ·`, email]] : phone || email ? [[phone ?? email!]] : []),
];
export const contactLines = (company: Reach): string[] =>
  contactParts(company).map((parts) => parts.join(' '));

type Size = { width: number; height: number };

/** One that isn't much wider than tall is a sign rather than a name: that goes beside it. */
export const needsName = ({ width, height }: Size): boolean => width < 2 * height;

/** How large a logo is shown where there is only so much room. It never grows. */
export function fitted(logo: Size, room: Size): Size {
  const scale = Math.min(room.width / logo.width, room.height / logo.height, 1);
  const whole = (side: number) => Math.max(1, Math.round(side * scale));
  return { width: whole(logo.width), height: whole(logo.height) };
}
