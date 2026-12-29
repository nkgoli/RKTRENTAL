import type { Side } from '@/lib/auth/person';
import type { MailStatus } from '@/lib/mail/status';
import { MAX_FILE_BYTES } from '@/lib/storage/types';

/** What a landlord and their tenants write to each other. Everything here is safe in the browser. */

export const MESSAGE_LENGTH = 5000;
export const MOST_FILES = 5;
/** Of all the files of one message together. */
const MOST_BYTES = 50 * 1024 * 1024;
/** What there is to choose from. A phone turns its photos into one of these by itself. */
export const FILE_ENDINGS = ['.jpg', '.jpeg', '.png', '.pdf', '.doc', '.docx'];

/** So many conversations are listed at first, and so many more each time. */
export const ROWS = 30;

export class MessageError extends Error {}
/** Where nobody can say why. */
export const NOT_SENT = 'Not sent. Try again.';

export const notAFile = (name: string) =>
  `“${name}” can’t be sent. Choose a photo, a PDF or a Word file.`;

/** Why these files can’t go with a message, as far as that can be told without reading them. */
export function filesProblem(files: readonly { name: string; size: number }[]): string | null {
  if (files.length > MOST_FILES) return `A message can have up to ${MOST_FILES} files.`;
  const known = [...FILE_ENDINGS, '.heic'];
  const wrong = files.find(({ name }) => !known.some((end) => name.toLowerCase().endsWith(end)));
  if (wrong) return notAFile(wrong.name);
  if (files.some(({ size }) => size > MAX_FILE_BYTES)) return 'A file can have up to 25 MB.';
  return files.reduce((sum, { size }) => sum + size, 0) > MOST_BYTES
    ? 'Together, the files can have up to 50 MB.'
    : null;
}

/** The tenants of a conversation as they are kept, and as they stand in its address. */
export const membersOf = (ids: readonly string[]): string =>
  [...new Set(ids.map((id) => id.trim()).filter(Boolean))].sort().join(',');
export const idsOf = (members: string): string[] => members.split(',').filter(Boolean);
/** As they are kept, however somebody wrote them into an address. */
export const membersFrom = (value: string): string => membersOf(idsOf(value));

/** Where somebody reads and writes: what stands before `?with=`. */
export const PLACE: Record<Side, string> = { LANDLORD: '/inbox', TENANT: '/messages' };
export const inboxPath = (side: Side, members: string): string => `${PLACE[side]}?with=${members}`;
/** Where the team writes to a whole building. */
export const everyonePath = (propertyId: string): string => `/inbox?everyone=${propertyId}`;

export type SentFile = {
  id: string;
  name: string;
  sizeBytes: number;
  /** It can be shown, and not only downloaded. */
  photo: boolean;
};

export type Said = {
  id: string;
  /** What it was sent with, for whoever wrote it: it says which of theirs has arrived. */
  key: string | null;
  /** Its place in the conversation, from 1. */
  number: number;
  side: Side;
  by: string;
  /** Written by whoever reads it. */
  mine: boolean;
  text: string;
  at: string;
  /** The building every home of which it went to. */
  everyoneAt: string | null;
  files: SentFile[];
};

/** How a message gets to a tenant: in the app, by email because they have no login, or not at all. */
export type Reach = 'app' | 'email' | 'none';

/** A tenant in a conversation, as the landlord sees them. */
export type Talker = {
  id: string;
  name: string;
  phone: string | null;
  reach: Reach;
  /** The number of the newest message they have looked at. */
  seen: number;
  /** What became of the email about the landlord's newest message. */
  mail: MailStatus | null;
};

/** The home that tenants share, or shared until they left. */
export type Shared = {
  unitId: string;
  name: string;
  /** Its number. A house has none, and nor have two homes. */
  no: string;
  left: boolean;
};

export type Thread = {
  members: string;
  /** Who is in it besides the landlord, and besides the tenant who reads it. */
  names: string[];
  /** The rest is for the landlord. Tenants don't learn who has read what, or anybody's phone number. */
  home: Shared | null;
  people: Talker[];
  /** The newest, or those before or after a number. The oldest of them comes first. */
  messages: Said[];
  /** Something in it waits for whoever reads it. */
  unread: boolean;
};

/** One line in the list of conversations. */
export type Row = {
  members: string;
  names: string[];
  home: string | null;
  no: string;
  unread: boolean;
  /** Null where nobody has written yet: a tenant can begin there. */
  at: string | null;
  /** Who wrote last: "You", a first name, or nobody where that goes without saying. */
  by: string | null;
  /** The beginning of it. */
  text: string;
};
/** One that went to a whole building. */
export type Notice = {
  id: string;
  building: string;
  homes: number;
  at: string;
  by: string | null;
  text: string;
};

/** What became of a message to a whole building. */
export type Everyone = {
  said: Said;
  homes: {
    members: string;
    names: string[];
    home: string | null;
    no: string;
    /** One of them has looked at it. */
    seen: boolean;
    /** It gets to at least one of them. */
    reached: boolean;
  }[];
};

/** With whom a landlord can begin. */
export type Household = {
  members: string;
  people: { id: string; name: string }[];
  home: string | null;
  no: string;
  /** They live there today: a message to the whole building goes to them, too. */
  living: boolean;
  left: boolean;
};
export type Building = {
  id: string;
  name: string;
  homes: Household[];
};
export type People = {
  buildings: Building[];
  /** Who has moved out, and who isn't on a lease yet. */
  others: Household[];
};

export type Inbox = {
  rows: Row[];
  notices: Notice[];
  /** There are more of both than these. */
  more: boolean;
  thread: Thread | null;
  everyone: Everyone | null;
  people: People | null;
};
/** What is open beside the list. */
export type Opened = { members?: string; sent?: string; people?: boolean };

/** One that waits for the landlord. */
export type Waiting = {
  members: string;
  names: string[];
  home: Shared | null;
  by: string;
  text: string;
  at: string;
  /** The day it was written, for whoever reads it: "2026-12-23". */
  day: string;
};

/** What a home is called beside the plate that has its number. */
export const besidePlate = (home: string, no: string): string =>
  no ? home.slice(0, -no.length).trimEnd() : home;

/** The beginning of a message on one line, or what came without words. */
export function beginning(text: string, files: number, photos: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line) return line.length > 160 ? `${line.slice(0, 159).trimEnd()}…` : line;
  if (photos === files) return files === 1 ? 'Photo' : `${files} photos`;
  return files === 1 ? 'File' : `${files} files`;
}

const LINK = /https?:\/\/[^\s<>"“”]+/gi;
/** What ends a sentence isn't part of an address in it. */
const LEFT_OVER = /[.,;:!?'’»*_…]+$/;

/** A text in pieces: its web addresses, and what stands between them. */
export function piecesOf(text: string): { text: string; href?: string }[] {
  const pieces: { text: string; href?: string }[] = [];
  let from = 0;
  for (const { 0: found, index } of text.matchAll(LINK)) {
    let href = found.replace(LEFT_OVER, '');
    // A bracket is, when it was opened there.
    while (href.endsWith(')') && href.split('(').length < href.split(')').length)
      href = href.slice(0, -1).replace(LEFT_OVER, '');
    if (!URL.canParse(href)) continue;
    if (index > from) pieces.push({ text: text.slice(from, index) });
    pieces.push({ text: href, href });
    from = index + href.length;
  }
  if (from < text.length) pieces.push({ text: text.slice(from) });
  return pieces;
}
