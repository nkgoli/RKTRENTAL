import { fullDay, monthDay, usd } from '@/lib/homes/look';
import { toCents, type Cents } from '@/lib/ledger/core';
import { parseMoney } from '@/lib/leases/core';
import { parseIsoDate, validPhone, type FormLike } from '@/lib/tenants/validation';

/**
 * A home as it is offered to everybody who has the address of its page. Nothing here needs the
 * database, so the form in the browser uses it too.
 */

export const PETS = {
  NONE: 'No pets',
  CATS: 'Cats',
  DOGS: 'Dogs',
  BOTH: 'Cats and dogs',
} as const;
export type Pets = keyof typeof PETS;
const petsFrom = (value: string): Pets | null =>
  Object.hasOwn(PETS, value) ? (value as Pets) : null;

export const MAX_TEXT = 3000;
export const MAX_PHOTOS = 20;

export type ListingInput = {
  /** A month. */
  rentCents: Cents;
  /** Null: nothing is said about it. */
  depositCents: Cents | null;
  moveInFeeCents: Cents | null;
  /** The first day somebody can move in. Null: now. */
  freeOn: Date | null;
  pets: Pets | null;
  text: string | null;
  phone: string | null;
  showsAddress: boolean;
  /** Those everybody sees, the first one first. */
  photos: string[];
};
export type ListingField =
  | Exclude<keyof ListingInput, 'rentCents' | 'depositCents' | 'moveInFeeCents'>
  | 'rent'
  | 'deposit'
  | 'moveInFee';
export type ListingProblems = Partial<Record<ListingField, string>>;

/** What a manager can do something about. */
export class ListingError extends Error {
  constructor(
    message: string,
    public readonly field?: ListingField,
  ) {
    super(message);
  }
}

/** What somebody typed, or what is wrong with it. */
export function parseListing(
  form: FormLike,
): { ok: true; data: ListingInput } | { ok: false; problems: ListingProblems } {
  const problems: ListingProblems = {};
  const typed = (name: ListingField) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.trim() : '';
  };
  const money = (name: 'rent' | 'deposit' | 'moveInFee') => {
    const value = typed(name);
    const amount = value ? parseMoney(value) : null;
    if (value && !amount) problems[name] = 'Enter an amount, for example 1850.';
    return amount ? toCents(amount) : null;
  };
  const rentCents = money('rent') ?? 0;
  if (!rentCents && !problems.rent) problems.rent = 'Enter the rent.';
  const depositCents = money('deposit');
  const moveInFeeCents = money('moveInFee') || null;
  const day = typed('freeOn');
  const freeOn = day ? parseIsoDate(day) : null;
  if (day && !freeOn) problems.freeOn = 'Choose a day.';
  const text = typed('text').replace(/\r\n?/g, '\n');
  if (text.length > MAX_TEXT) problems.text = `Use ${MAX_TEXT} characters or fewer.`;
  const phone = typed('phone');
  if (phone && !validPhone(phone)) problems.phone = 'Enter a valid phone number.';
  const photos = [...new Set(typed('photos').split(',').filter(Boolean))];
  if (photos.length > MAX_PHOTOS) problems.photos = `Choose up to ${MAX_PHOTOS} photos.`;
  if (Object.keys(problems).length) return { ok: false, problems };
  return {
    ok: true,
    data: {
      rentCents,
      depositCents,
      moveInFeeCents,
      freeOn,
      pets: petsFrom(typed('pets')),
      text: text || null,
      phone: phone || null,
      showsAddress: form.get('showsAddress') !== null,
      photos,
    },
  };
}

/** What the law of a state says about a deposit. */
export type DepositCap = {
  /** Its name. */
  state: string;
  /** How many times the rent. */
  months: number;
  /** In dollars: higher rents have no limit. */
  rentUpTo?: number;
  note?: string;
};

/** That a deposit is higher than the law allows; empty when it isn't. */
export function depositNote(cap: DepositCap | null, rentCents: Cents, depositCents: Cents): string {
  if (!cap || !rentCents || (cap.rentUpTo && rentCents > cap.rentUpTo * 100)) return '';
  const most = Math.floor(cap.months * rentCents);
  if (depositCents <= most) return '';
  return `${cap.state} limit: ${usd(most)}${cap.note ? ` (${cap.note})` : ''}`;
}

/* ------------------------------------------------------------------------------- What it says */

export type HomeSize = {
  bedrooms: number | null;
  bathrooms: number | null;
  squareFeet: number | null;
};

const counted = (count: number, word: string) => `${count} ${count === 1 ? word : `${word}s`}`;

/** "2 beds · 1 bath · 900 sq ft", as far as it is known. */
export const sizeOf = ({ bedrooms, bathrooms, squareFeet }: HomeSize): string =>
  [
    bedrooms === null ? null : bedrooms ? counted(bedrooms, 'bed') : 'Studio',
    bathrooms === null ? null : counted(bathrooms, 'bath'),
    squareFeet && `${squareFeet.toLocaleString('en-US')} sq ft`,
  ]
    .filter(Boolean)
    .join(' · ');

/** What the name of a home can say about it: "Townhome 6", "Loft B". */
const NAMED = /^(townhome|townhouse|loft|cottage|duplex|condo)\b/i;

/** "2-bed apartment in Austin": what it is, without saying where exactly. */
export function kindOf({
  bedrooms,
  number,
  inBuilding,
  city,
}: Pick<HomeSize, 'bedrooms'> & { number: string; inBuilding: boolean; city: string }): string {
  const named = NAMED.exec(number.trim())?.[1].toLowerCase();
  const place = named ?? (inBuilding ? 'apartment' : 'home');
  const what =
    bedrooms === 0
      ? 'Studio'
      : bedrooms
        ? `${bedrooms}-bed ${place}`
        : place[0].toUpperCase() + place.slice(1);
  return `${what} in ${city}`;
}

/** Its size is that of the large one. */
export type Picture = { id: string; width: number; height: number };

/** What everybody sees of a home. */
export type Offered = {
  /** The last part of its address. */
  slug: string;
  /** Its street address, or what it is where that isn't shown. */
  title: string;
  /** "Austin, TX 78701" under a street address. */
  place: string | null;
  /** "2-bed apartment in Austin" */
  kind: string;
  size: string;
  rentCents: Cents;
  depositCents: Cents | null;
  moveInFeeCents: Cents | null;
  /** Null once that day has come. */
  freeOn: string | null;
  pets: Pets | null;
  /** "Dishwasher", "Shared laundry" */
  features: string[];
  text: string | null;
  phone: string | null;
  photos: Picture[];
};

/** When somebody can move in: "Now", or "Jan 1". */
export const freeText = (freeOn: string | null, today: string): string =>
  !freeOn || freeOn <= today
    ? 'Now'
    : freeOn.slice(0, 4) === today.slice(0, 4)
      ? monthDay(freeOn)
      : fullDay(freeOn);

/** What it costs and what goes with it, each with its name. */
export function termsOf(
  { freeOn, depositCents, moveInFeeCents, pets }: Omit<Offered, 'title' | 'photos'>,
  today: string,
): { label: string; value: string }[] {
  const terms = [
    { label: 'Available', value: freeText(freeOn, today) },
    depositCents !== null && { label: 'Deposit', value: depositCents ? usd(depositCents) : 'None' },
    moveInFeeCents !== null && { label: 'Move-in fee', value: usd(moveInFeeCents) },
    pets && { label: 'Pets', value: pets === 'NONE' ? 'None' : PETS[pets] },
  ];
  return terms.filter((term) => term !== false && term !== null);
}

/** The ad as text, for any other place that takes one. */
export function adText(home: Offered, url: string, today: string): string {
  const { title, place, kind, size, rentCents, features, text, phone } = home;
  return [
    `${kind} · ${usd(rentCents)} a month`,
    [
      place && `${title}, ${place}`,
      size,
      ...termsOf(home, today).map(({ label, value }) => `${label}: ${value}`),
      features.join(', '),
    ]
      .filter(Boolean)
      .join('\n'),
    text,
    [`Photos and application: ${url}`, phone && `Phone: ${phone}`].filter(Boolean).join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/* -------------------------------------------------------------------------------- Addresses */

/** Words as part of an address: "Rocket Homes, LLC" is "rocket-homes-llc". */
export const slugOf = (words: string): string =>
  words
    .normalize('NFKD')
    .replace(/[\u0300-\u036f’']/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');

export const landlordHref = (landlord: string) => `/rent/${landlord}`;
export const listingHref = (landlord: string, home: string) => `/rent/${landlord}/${home}`;

/** The two sizes every photo is there in: for lists and phones, and for the whole screen. */
export const PHOTO_WIDTHS = { small: 640, large: 1600 } as const;
export type PhotoSize = keyof typeof PHOTO_WIDTHS;
export const photoHref = (landlord: string, home: string, photo: string, size: PhotoSize) =>
  `${listingHref(landlord, home)}/photos/${photo}-${size}.jpg`;
/** What an image needs to load the smaller one where that is enough. */
export function photoSources(landlord: string, home: string, { id, width, height }: Picture) {
  const less = Math.min(1, PHOTO_WIDTHS.small / Math.max(width, height));
  return {
    src: photoHref(landlord, home, id, 'large'),
    srcSet: [
      `${photoHref(landlord, home, id, 'small')} ${Math.round(width * less)}w`,
      `${photoHref(landlord, home, id, 'large')} ${width}w`,
    ].join(', '),
    width,
    height,
  };
}
