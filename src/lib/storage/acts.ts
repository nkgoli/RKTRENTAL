import type { FileTarget, StoredDocument } from './types';

/** Where somebody can put a file, and what says that it is there. */
const PLACES = [
  ['lease', 'leaseId'],
  ['unit', 'unitId'],
  ['property', 'propertyId'],
] as const;

/** Where a file belongs, as far as somebody can choose that. */
export function placeOf(file: Pick<StoredDocument, (typeof PLACES)[number][1]>): FileTarget | null {
  for (const [kind, column] of PLACES) {
    const id = file[column];
    if (id) return { kind, id };
  }
  return null;
}

/** What decides about a file. */
export type Placed = Pick<
  StoredDocument,
  'kind' | 'leftOutAt' | 'depositLetterOf' | 'maintenancePhoto'
> & {
  agreementFiles?: readonly {
    agreement: { signedAt: Date | null; supersededAt?: Date | null };
  }[];
};

/** Whether a file goes out with its lease, to be signed with it. */
export const goesOut = ({ kind, leftOutAt }: Pick<StoredDocument, 'kind' | 'leftOutAt'>): boolean =>
  kind === 'ADDENDUM' && !leftOutAt;

/** What a manager can do about a file by hand. */
export type FileActs = {
  /** What it was sent with. Its name, its type and its place stay, and it can't be deleted. */
  sentWith: 'lease' | 'statement' | null;
  /** Whether it shows a repair: it stays a photo of that. */
  ofRepair: boolean;
  /** Keep an addendum that was sent out of the lease's next version, or take it in again. */
  leave: 'out' | 'back' | null;
};

/** What can be done about a file that nobody was sent, and that shows no repair. */
export const FREE: FileActs = { sentWith: null, ofRepair: false, leave: null };

/**
 * What was sent stays as it was, whoever has signed it. Only the next version can go without it, and not
 * even that while everyone's signatures stand under it.
 */
export function actsOn(file: Placed): FileActs {
  const copies = file.agreementFiles ?? [];
  const signed = copies.some(({ agreement }) => agreement.signedAt && !agreement.supersededAt);
  const wentOut = file.kind === 'ADDENDUM' && copies.length > 0;
  return {
    sentWith: copies.length ? 'lease' : file.depositLetterOf ? 'statement' : null,
    ofRepair: Boolean(file.maintenancePhoto),
    leave: !wentOut ? null : file.leftOutAt ? 'back' : signed ? null : 'out',
  };
}

/** A file as its menu and its form need it. */
export type FileEntry = {
  id: string;
  name: string;
  kind: string;
  mimeType: string;
  caption: string | null;
  /** "lease:", "unit:" or "property:", and the id of that. */
  place: string;
  acts: FileActs;
};

/** What a file is called in a list: a photo by what it shows. */
export const fileTitle = ({
  kind,
  caption,
  name,
}: Pick<FileEntry, 'kind' | 'caption' | 'name'>): string => (kind === 'PHOTO' && caption) || name;

/** Null for one that stands with something else, like a receipt: that is where it is changed. */
export function fileEntry(
  file: Placed &
    Pick<
      StoredDocument,
      'id' | 'name' | 'mimeType' | 'caption' | 'leaseId' | 'unitId' | 'propertyId'
    >,
): FileEntry | null {
  const { id, name, kind, mimeType, caption = null } = file;
  const at = placeOf(file);
  return (
    at && { id, name, kind, mimeType, caption, place: `${at.kind}:${at.id}`, acts: actsOn(file) }
  );
}
