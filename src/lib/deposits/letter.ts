import type { Prisma, PrismaClient } from '@prisma/client';
import { PDFDocument, type PDFPage } from 'pdf-lib';
import { AT_NAME } from '@/lib/condition/core';
import { drawThenAndNow, picturesOf, shownIn } from '@/lib/condition/pdf';
import { longDate } from '@/lib/lease-create/format';
import { formatMoney } from '@/lib/ledger/statement';
import {
  columnWidth,
  COLUMN_GAP,
  LEFT,
  MUTED,
  Paper,
  printable,
  RIGHT,
  STYLES,
  type AmountRow,
  type Shown,
  type Style,
} from '@/lib/pdf/paper';
import type { WebPicture } from '@/lib/storage/pictures';
import type { StorageAdapter } from '@/lib/storage/types';
import { howPaid, type Line, type Statement } from './core';
import { demandOf } from './law';
import type { ReadStatement } from './store';

/** The statement as a letter: to be mailed, handed over or read in the app. */

export type Letter = {
  statement: Statement;
  /** Of the home. Its law can ask for certain words. */
  state: string;
  /** The day it is written. */
  on: Date;
  /** What the rooms looked like that something was taken off for. */
  rooms: { name: string; then: Shown[]; now: Shown[] }[];
  /** A photo, the pages of a PDF, or neither where the file can't be read. */
  receipts: { name: string; photo?: WebPicture; pages?: PDFDocument }[];
};

const day = (iso: string) => longDate(new Date(iso));
const money = (cents: number) => (cents < 0 ? `−${formatMoney(-cents)}` : formatMoney(cents));

/** The words of Michigan's law stand out by at least four points from all the others. */
const LOUD: Style = { size: 15, leading: 20.5, face: 'bold' };
const RESULT: Style = { size: 14.5, leading: 20, face: 'bold' };

export async function letterPdf({ state, on, ...given }: Letter): Promise<Uint8Array> {
  const { receipts } = given;
  const { statement, rooms, names } = await printable({
    statement: given.statement,
    rooms: given.rooms.map(({ name, then, now }) => ({
      name,
      // The photos themselves are no text.
      labels: [then, now].map((all) => all.map((one) => ({ ...one, photo: undefined }))),
    })),
    names: receipts.map(({ name }) => name),
  });
  const { home, tenants, landlord, replyTo, address, sendTo, paid, deductions } = statement;
  const title = 'Deposit statement';
  const paper = await Paper.open(
    { title: `${title}, ${home}`, creator: 'RocketRental deposit statement', on },
    JSON.stringify([statement, rooms, names]),
  );
  paper.addPage();

  /** An address, or whoever lives there. */
  const block = (text: string, style: Style = STYLES.body) =>
    paper.lines(
      text.split('\n').flatMap((line) => paper.wrap(line, 300, style)),
      LEFT,
      style,
    );
  const first = paper.y;
  block(landlord, STYLES.strong);
  const under = paper.y;
  const date = longDate(on);
  paper.y = first;
  paper.lines([date], RIGHT - paper.widthOf(date, STYLES.body), STYLES.body);
  paper.y = under;
  if (replyTo) block(replyTo);
  paper.y -= 24;
  block(tenants.join('\n'), STYLES.strong);
  block(sendTo ?? address);

  paper.heading(title, 150, STYLES.title, 28);
  paper.y -= 4;
  paper.rule(paper.y);
  paper.y -= 14;
  const { held, unpaid, inHand, owing, back, short, kept } = statement;
  const result = short ? 'Still owed' : paid ? 'Returned to you' : 'To return';
  const amount = formatMoney(short || back);
  paper.facts(
    [
      { label: 'Home', value: address },
      { label: 'Lived there', value: `${day(statement.from)} to ${day(statement.until)}` },
      {
        label: result,
        value: paid ? [amount, howPaid(paid), day(paid.on)].join(', ') : amount,
      },
    ],
    { columns: 3 },
  );
  paper.rule(paper.y);

  const table = (name: string, rows: AmountRow[], total: number) => {
    if (!rows.length) return;
    paper.heading(name, 60, STYLES.heading, 18);
    paper.amounts([
      ...rows,
      ...(rows.length > 1 ? [{ label: 'Total', when: '', amount: money(total), total: true }] : []),
    ]);
  };
  const row = ({ name, cents, due, of }: Line): AmountRow => ({
    label: name,
    when: due ? `Due ${day(due)}` : of === undefined ? '' : `of ${formatMoney(of)}`,
    amount: money(cents),
  });
  const off = deductions.reduce((sum, { cents }) => sum + cents, 0);
  table('Held', held.map(row), inHand);
  table('Unpaid', unpaid.map(row), owing - off);
  table(
    'Deductions',
    deductions.map(({ what, room, cents }) => ({
      label: what,
      when: room ?? '',
      amount: money(cents),
    })),
    off,
  );

  paper.y -= 14;
  paper.room(30);
  paper.rule(paper.y, LEFT, RIGHT, MUTED);
  paper.y -= 8;
  const top = paper.y;
  paper.lines([result], LEFT, RESULT);
  paper.y = top;
  paper.lines([amount], RIGHT - paper.widthOf(amount, RESULT), RESULT);

  // Only a claim on the deposit needs them.
  const { words, loud, sworn } = kept ? demandOf(state) : {};
  if (words) {
    paper.y -= 18;
    const said = words({
      claim: formatMoney(kept),
      address: (replyTo ?? '').replaceAll('\n', ', '),
    });
    paper.text(said, loud ? LOUD : STYLES.notice);
  }

  // Somebody can sign it by hand.
  paper.y -= sworn ? 18 : 0;
  paper.room(sworn ? 80 : 56);
  if (sworn) paper.text(sworn, STYLES.strong);
  paper.y -= 38;
  const line = paper.y;
  paper.rule(line, LEFT, LEFT + columnWidth(2), MUTED);
  paper.rule(line, LEFT + columnWidth(2) + COLUMN_GAP, RIGHT, MUTED);
  paper.y = line - 4;
  paper.lines([landlord], LEFT, STYLES.small);
  paper.y = line - 4;
  paper.lines(['Date'], LEFT + columnWidth(2) + COLUMN_GAP, STYLES.small);

  const labelled = (all: readonly Shown[], labels: readonly { label: string; text?: string }[]) =>
    all.map((one, index): Shown =>
      'photo' in one
        ? { ...one, label: labels[index].label }
        : { text: labels[index].text ?? '', label: labels[index].label },
    );
  for (const [index, { name, labels }] of rooms.entries()) {
    const { then, now } = given.rooms[index];
    const [before, after] = labels as { label: string; text?: string }[][];
    if (!then.length && !now.length) continue;
    paper.heading(name, 220);
    if (then.length) {
      await drawThenAndNow(paper, labelled(then, before), labelled(now, after));
      continue;
    }
    paper.lines([AT_NAME.MOVE_OUT], LEFT, STYLES.strong);
    paper.y -= 4;
    await paper.inTwos(labelled(now, after));
  }
  const files = [];
  for (const [index, { photo, pages }] of receipts.entries())
    files.push({
      name: names[index],
      photo,
      pages: pages && (await copied(pages, paper.pdf)),
    });
  const photos = files.flatMap(({ name, photo }) => (photo ? { photo, label: name } : []));
  const others = files.filter(({ photo }) => !photo);
  if (files.length) {
    paper.heading('Receipts', photos.length ? 220 : 40);
    paper.lines(
      others.flatMap(({ name, pages }) =>
        paper.wrap(
          pages ? `${name}, attached` : `${name}, can’t be shown`,
          RIGHT - LEFT,
          STYLES.body,
        ),
      ),
      LEFT,
      STYLES.body,
    );
    if (others.length && photos.length) paper.y -= 10;
    await paper.inTwos(photos);
  }
  paper.foot(`${home}  ·  ${title}`);
  // They keep their own look, and come last.
  for (const page of files.flatMap(({ pages }) => pages ?? [])) paper.pdf.addPage(page);
  return paper.pdf.save();
}

/** All pages of a receipt. Some files only begin like a PDF. */
async function copied(from: PDFDocument, to: PDFDocument): Promise<PDFPage[] | undefined> {
  try {
    const pages = await to.copyPages(from, from.getPageIndices());
    return pages.length ? pages : undefined;
  } catch {
    return undefined;
  }
}

const entries = {
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  include: { photo: { select: { id: true, storageKey: true } } },
} as const satisfies Prisma.ConditionRoom$entriesArgs;

/** Draws the letter for a statement, with everything that shows why something was taken off. */
export async function letterOf(
  client: PrismaClient,
  organizationId: string,
  { statement, deposit }: Pick<ReadStatement, 'statement' | 'deposit'>,
  { now, storage }: { now: Date; storage: Pick<StorageAdapter, 'get'> },
): Promise<Uint8Array> {
  const deductions = deposit.row?.deductions ?? [];
  const ids = [...new Set(deductions.flatMap(({ room }) => room?.id ?? []))];
  const found = await client.conditionRoom.findMany({
    where: { organizationId, id: { in: ids } },
    include: { entries, before: { include: { entries } } },
  });
  const rooms = ids.flatMap((id) => found.find((room) => room.id === id) ?? []);
  const files = deductions.flatMap((one) => one.files);
  const [photos, pictures] = await Promise.all([
    picturesOf(
      rooms.flatMap(({ entries, before }) =>
        [...entries, ...(before?.entries ?? [])].flatMap(({ photo }) => photo ?? []),
      ),
      storage,
    ),
    picturesOf(
      files.filter(({ mimeType }) => mimeType.startsWith('image/')),
      storage,
    ),
  ]);
  const shown = (all: (typeof found)[number]['entries']) =>
    shownIn(
      all.map(({ photo, text, by, createdAt }) => ({
        ...{ photo: photo?.id ?? null, text, by, on: createdAt.toISOString() },
      })),
      photos,
    );
  const receipts: Letter['receipts'] = [];
  for (const { id, name, mimeType, storageKey } of files) {
    const photo = pictures.get(id);
    const file = mimeType === 'application/pdf' ? await storage.get(storageKey) : null;
    const pages = file && (await PDFDocument.load(file.body).catch(() => null));
    receipts.push({ name, ...(photo && { photo }), ...(pages && { pages }) });
  }
  return letterPdf({
    statement,
    state: deposit.last.unit.property.state,
    on: now,
    rooms: rooms.map(({ name, entries, before }) => ({
      name,
      then: shown(before?.entries ?? []),
      now: shown(entries),
    })),
    receipts,
  });
}
