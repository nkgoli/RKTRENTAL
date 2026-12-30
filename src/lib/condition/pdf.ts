import type { PrismaClient } from '@prisma/client';
import type { Person, Side } from '@/lib/auth/person';
import { letterheadOf } from '@/lib/company/letterhead';
import { db } from '@/lib/db/client';
import { listText, longDate, placeText } from '@/lib/lease-create/format';
import { landlordIn } from '@/lib/leases/landlord';
import {
  columnWidth,
  COLUMN_GAP,
  LEFT,
  MUTED,
  Paper,
  printable,
  stamp,
  STYLES,
  type Letterhead,
  type Shown,
} from '@/lib/pdf/paper';
import { formatDate } from '@/lib/properties/format';
import { dateIn } from '@/lib/reader-day';
import { getStorage } from '@/lib/storage/config';
import { webPictures, type WebPicture } from '@/lib/storage/pictures';
import type { StorageAdapter } from '@/lib/storage/types';
import { AT_NAME, SIDES, type At, type Entry, type Report } from './core';
import { loadCondition } from './load';

/** A report on paper: to keep, to send, or to sign by hand. */

type Content = {
  at: At;
  home: string;
  address: string;
  landlord: string;
  tenants: string[];
  day: string | null;
  report: Pick<Report, 'rooms' | 'confirmed'>;
};

const SIGNS: Record<Side, string> = { LANDLORD: 'Landlord', TENANT: 'Tenant' };
type Photos = ReadonlyMap<string, WebPicture>;

/** What was added to a room, the photos first. Its days are those of whoever reads it. */
export function shownIn(
  entries: readonly Pick<Entry, 'photo' | 'text' | 'by' | 'on' | 'edited'>[],
  photos: Photos,
  zone: string | undefined,
): Shown[] {
  const dayOf = (moment: string) => formatDate(dateIn(zone, new Date(moment)));
  const inOrder = [
    ...entries.filter(({ photo }) => photo),
    ...entries.filter(({ photo }) => !photo),
  ];
  return inOrder.map(({ photo, text, by, on, edited }) => {
    const label = `${by}, ${dayOf(on)}${edited ? `, edited ${dayOf(edited)}` : ''}`;
    const picture = photo && photos.get(photo);
    return picture
      ? { photo: picture, label }
      : { text: text ?? 'This photo can’t be opened.', label };
  });
}

/** What a room was like at first and at the end, beside each other. */
export async function drawThenAndNow(paper: Paper, then: Shown[], now: Shown[]): Promise<void> {
  const none: Shown = { text: '', label: 'Nothing added' };
  const beside = Array.from({ length: Math.max(then.length, now.length, 1) }, (_, row) => row);
  const top = paper.y;
  paper.lines([AT_NAME.MOVE_IN], LEFT, STYLES.strong);
  paper.y = top;
  paper.lines([AT_NAME.MOVE_OUT], LEFT + columnWidth(2) + COLUMN_GAP, STYLES.strong);
  paper.y -= 4;
  await paper.pairs(
    beside.map((row) => [
      then[row] ?? (row ? undefined : none),
      now[row] ?? (row ? undefined : none),
    ]),
  );
}

export async function conditionPdf(
  content: Content,
  photos: Photos,
  now: Date,
  { letterhead = null, zone }: { letterhead?: Letterhead | null; zone?: string } = {},
): Promise<Uint8Array> {
  const { at, home, address, landlord, tenants, day, report } = await printable(content);
  const title = `${AT_NAME[at]} condition`;
  const paper = await Paper.open(
    { title: `${title}, ${home}`, creator: 'RocketRental condition report', on: now },
    JSON.stringify([home, address, landlord, tenants, report, { ...letterhead, logo: null }]),
  );
  paper.addPage();
  if (letterhead) {
    await paper.letterhead(letterhead);
    paper.y -= 26;
  }
  paper.lines([title], LEFT, STYLES.title);
  paper.y -= 12;
  paper.rule(paper.y);
  paper.y -= 14;
  paper.facts([
    { label: 'Home', value: address },
    { label: AT_NAME[at], value: day ? longDate(new Date(day)) : '' },
    { label: 'Landlord', value: landlord },
    { label: 'Tenant', value: listText(tenants) },
  ]);
  paper.rule(paper.y);

  for (const { name, entries, before } of report.rooms) {
    const [then, now] = [before, entries].map((all) => shownIn(all, photos, zone));
    const some = [...then, ...now];
    paper.heading(name, some.some((one) => 'photo' in one) ? 220 : 50);
    if (!some.length) paper.lines(['Nothing added'], LEFT, STYLES.small);
    else if (at === 'MOVE_IN') await paper.inTwos(now);
    else await drawThenAndNow(paper, then, now);
  }

  // Who has confirmed it in the app, and a line for everybody else.
  const { confirmed } = report;
  paper.heading(SIDES.every((side) => confirmed[side]) ? 'Confirmed' : 'Signatures', 60);
  const top = paper.y;
  const width = columnWidth(2);
  for (const [index, side] of SIDES.entries()) {
    const x = LEFT + index * (width + COLUMN_GAP);
    const who = confirmed[side];
    paper.y = top;
    if (who?.paper) {
      paper.lines(paper.wrap(who.by, width, STYLES.strong), x, STYLES.strong);
      const [signed, recorded] = [who.on, who.paper.on].map((moment) => new Date(moment));
      const said = [
        `${SIGNS[side]}, on paper, ${longDate(dateIn(zone, signed))}`,
        `Recorded by ${who.paper.by}, ${stamp(recorded)}`,
      ];
      for (const one of said) paper.lines(paper.wrap(one, width, STYLES.small), x, STYLES.small);
    } else if (who) {
      paper.lines(paper.wrap(who.by, width, STYLES.strong), x, STYLES.strong);
      paper.lines([`${SIGNS[side]}, ${stamp(new Date(who.on))}`], x, STYLES.small);
    } else {
      paper.y -= 24;
      paper.rule(paper.y, x, x + width, MUTED);
      paper.y -= 4;
      const under = paper.y;
      paper.lines([SIGNS[side]], x, STYLES.small);
      paper.y = under;
      paper.lines(['Date'], x + width - 70, STYLES.small);
    }
  }
  paper.foot(`${home}  ·  ${title}`);
  return paper.pdf.save();
}

/** Wide enough to see a scratch; smaller where there are very many. */
const sizeFor = (count: number) => (count > 120 ? 700 : 1000);
const AT_ONCE = 4;

/** Stored photos as they fit on paper. One that can't be read is left out. */
export async function picturesOf(
  files: readonly { id: string; storageKey: string }[],
  storage: Pick<StorageAdapter, 'get'>,
): Promise<Map<string, WebPicture>> {
  const pictures = new Map<string, WebPicture>();
  for (let from = 0; from < files.length; from += AT_ONCE)
    await Promise.all(
      files.slice(from, from + AT_ONCE).map(async ({ id, storageKey }) => {
        const kept = await storage.get(storageKey);
        const picture = kept && (await webPictures(kept.body, [sizeFor(files.length)]));
        if (picture) pictures.set(id, picture[0]);
      }),
    );
  return pictures;
}

/** The report as a file, for whoever may see it. */
export async function conditionFile(
  person: Person,
  reportId: string,
  {
    client = db,
    now = new Date(),
    storage = getStorage(),
  }: { client?: PrismaClient; now?: Date; storage?: Pick<StorageAdapter, 'get'> } = {},
): Promise<{ name: string; body: Uint8Array } | null> {
  const { organizationId, zone } = person;
  const found = await client.conditionReport.findFirst({
    where: { id: reportId, organizationId },
    select: { leaseId: true, at: true },
  });
  if (!found) return null;
  const view = await loadCondition(person, found.leaseId, found.at, { client, now });
  if (view?.report?.id !== reportId) return null;
  const { report, at, home, tenants, day } = view;
  const [letterhead, lease, office, files] = await Promise.all([
    letterheadOf(organizationId, { client, storage }),
    client.lease.findUniqueOrThrow({
      where: { id: found.leaseId },
      select: {
        termsSnapshot: true,
        unit: { select: { number: true, isImplicit: true, property: true } },
      },
    }),
    client.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true },
    }),
    client.document.findMany({
      where: {
        organizationId,
        id: {
          in: report.rooms.flatMap(({ entries, before }) =>
            [...before, ...entries].flatMap(({ photo }) => photo ?? []),
          ),
        },
      },
      select: { id: true, storageKey: true },
    }),
  ]);
  const content: Content = {
    at,
    home,
    address: placeText(lease.unit),
    landlord: landlordIn(lease.termsSnapshot).name || office.name,
    tenants,
    day,
    report,
  };
  return {
    name: `${home} ${AT_NAME[at].toLowerCase()} condition.pdf`,
    body: await conditionPdf(content, await picturesOf(files, storage), now, { letterhead, zone }),
  };
}
