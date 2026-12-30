import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { EXPENSE_CATEGORY_LABELS } from '@/lib/expenses/core';
import { placeName } from '@/lib/homes/plan';
import { toCents } from '@/lib/ledger/core';
import { placeNames, placeOf } from '@/lib/properties/places';
import { getStorage } from '@/lib/storage/config';
import type { StorageObject } from '@/lib/storage/types';
import type { ZipEntry } from '@/lib/zip';
import type { Taxes } from './core';
import { costsCsv, incomeCsv, summaryCsv, type CostRow } from './csv';

/** All receipts together; a larger file could not be opened everywhere. */
const ROOM = 3_500_000_000;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** What every computer takes as a name. */
const clean = (text: string) => text.replace(/[\\/:*?"<>|\s\p{Cc}]+/gu, ' ').trim();

/** A name nothing else in the folder has, whether in capitals or not. */
function free(taken: Set<string>, start: string, ending: string): string {
  for (let count = 1; ; count++) {
    const name = `${start}${count > 1 ? ` (${count})` : ''}${ending}`;
    if (taken.has(name.toLowerCase())) continue;
    taken.add(name.toLowerCase());
    return name;
  }
}

/**
 * What goes to whoever prepares the tax return: the year by line, each cost with its receipts, and
 * whatever came in besides the rent.
 */
export async function* taxFiles(
  organizationId: string,
  taxes: Taxes,
  year: string,
  {
    client = db,
    read = (storageKey) => getStorage().get(storageKey),
    room = ROOM,
  }: {
    client?: PrismaClient;
    read?: (storageKey: string) => Promise<StorageObject | null>;
    room?: number;
  } = {},
): AsyncGenerator<ZipEntry> {
  const inYear = { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31`) };
  const costs = await client.expense.findMany({
    where: { organizationId, occurredOn: inYear },
    select: {
      occurredOn: true,
      category: true,
      amount: true,
      vendor: true,
      description: true,
      ...placeNames,
      receipts: {
        select: { name: true, storageKey: true, sizeBytes: true, createdAt: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
    orderBy: [{ occurredOn: 'asc' }, { property: { name: 'asc' } }, { id: 'asc' }],
  });
  const income = await client.otherIncome.findMany({
    where: { organizationId, receivedOn: inYear },
    select: {
      receivedOn: true,
      category: true,
      amount: true,
      payer: true,
      description: true,
      ...placeNames,
    },
    orderBy: [{ receivedOn: 'asc' }, { property: { name: 'asc' } }, { id: 'asc' }],
  });
  const taken = new Set<string>();
  const rows: CostRow[] = [];
  let left = room;
  let missing = 0;
  for (const { occurredOn, amount, property, unit, receipts, ...cost } of costs) {
    const day = isoDay(occurredOn);
    const place = placeOf({ property, unit });
    const names: string[] = [];
    for (const receipt of receipts) {
      const file = receipt.sizeBytes <= left && (await read(receipt.storageKey).catch(() => null));
      if (!file) {
        missing += 1;
        names.push(`${receipt.name} (missing)`);
        continue;
      }
      left -= file.body.length;
      const ending = /\.\w+$/.exec(receipt.name)?.[0] ?? '';
      const own = receipt.name.slice(0, receipt.name.length - ending.length);
      const about = [day, EXPENSE_CATEGORY_LABELS[cost.category], placeName(place), own];
      const name = free(taken, clean(about.join(' ')).slice(0, 120).trim(), ending);
      names.push(name);
      yield { name: `Receipts/${name}`, bytes: file.body, at: receipt.createdAt };
    }
    rows.push({
      ...cost,
      day,
      property: property.name,
      home: place.unitNumber,
      cents: toCents(amount),
      receipts: names,
    });
  }
  const note = `${missing} ${missing === 1 ? 'receipt is' : 'receipts are'} missing, see Costs.csv`;
  const text = (name: string, csv: string) => ({ name, bytes: Buffer.from(csv), at: new Date() });
  yield text('Summary.csv', summaryCsv(taxes, year, missing ? [note] : []));
  yield text('Costs.csv', costsCsv(rows));
  if (income.length)
    yield text(
      'Other income.csv',
      incomeCsv(
        income.map(({ receivedOn, amount, property, unit, ...its }) => ({
          ...its,
          day: isoDay(receivedOn),
          property: property.name,
          home: placeOf({ property, unit }).unitNumber,
          cents: toCents(amount),
        })),
      ),
    );
}
