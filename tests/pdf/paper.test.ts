import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { LEFT, Paper, printable, RIGHT, stamp } from '@/lib/pdf/paper';
import { drawings, printedLines } from '../support/pdf';

const NOW = new Date('2026-12-26T09:30:00Z');
const open = async (text = '') => {
  const paper = await Paper.open({ title: 'A paper', creator: 'Test', on: NOW }, text);
  paper.addPage();
  return paper;
};
const read = async (paper: Paper) => PDFDocument.load(await paper.pdf.save());
const photo = async (width: number, height: number) => ({
  body: await sharp({ create: { width, height, channels: 3, background: '#8ad' } })
    .jpeg()
    .toBuffer(),
  width,
  height,
});

describe('what the fonts can write', () => {
  it('keeps the words of many languages as they are', async () => {
    const said = {
      name: 'Zoë García',
      other: ['李明', 'Олена', 'Ελένη', 'שרה', 'فاطمة'],
      text: 'He said "2 ½ keys" \\ 5 °C – fine\nNext line',
      none: null,
    };
    expect(await printable(said)).toEqual(said);
  });

  it('leaves a mark for what it can’t, once for each group', async () => {
    expect(await printable('Oven 🔥🔥 broken 👍🏽')).toBe('Oven \ufffd broken \ufffd');
    // One picture that is made of several.
    expect(await printable(['The 👨‍👩‍👧 home'])).toEqual(['The \ufffd home']);
    // The sign that makes a heart colorful goes, the heart stays or leaves its mark.
    expect(await printable('ok\ufe0f')).toBe('ok');
  });
});

it('writes a moment down so that it is the same for everybody', () => {
  expect(stamp(new Date('2026-10-20T10:02:00.400Z'))).toBe('October 20, 2026, 10:02:00 UTC');
});

describe('a table of amounts', () => {
  it('lines the amounts up on the right, and the sum in bold', async () => {
    const paper = await open();
    paper.amounts([
      { label: 'Held', when: 'Paid January 1, 2026', amount: '$1,850.00' },
      { label: 'To return', when: '', amount: '$50.00', total: true },
    ]);
    const lines = printedLines(await read(paper));
    const at = (text: string) => lines.find((line) => line.text === text)!;
    expect(at('Held').x).toBe(LEFT);
    expect(at('$1,850.00').y).toBe(at('Held').y);
    expect(at('$50.00').y).toBeLessThan(at('Held').y);
    for (const text of ['$1,850.00', '$50.00']) {
      expect(at(text).x).toBeGreaterThan(RIGHT - 70);
      expect(at(text).x).toBeLessThan(RIGHT);
    }
    expect(at('$50.00').font).not.toBe(at('$1,850.00').font);
  });
});

describe('two columns', () => {
  it('begins what stands beside each other at the same height, with its words under it', async () => {
    const paper = await open();
    const wide = await photo(1000, 625);
    await paper.pairs([
      [
        { photo: wide, label: 'Ana, Jan 2' },
        { text: 'Scratched', label: 'Ben, Jan 3' },
      ],
      [undefined, { text: 'A second note', label: 'Ben, Jan 4' }],
    ]);
    const pdf = await read(paper);
    const lines = printedLines(pdf);
    const at = (text: string) => lines.find((line) => line.text === text)!;
    const middle = (LEFT + RIGHT) / 2;
    expect(at('Ana, Jan 2').x).toBe(LEFT);
    expect(at('Scratched').x).toBeGreaterThan(middle);
    // The photo is higher than the note, so its words come further down.
    expect(at('Ben, Jan 3').y).toBeGreaterThan(at('Ana, Jan 2').y);
    // The next row begins under both.
    expect(at('A second note').y).toBeLessThan(at('Ana, Jan 2').y);
    const [, width, height, x] = /([\d.]+) 0 0 ([\d.]+) ([\d.]+) [\d.]+ cm/.exec(
      drawings(pdf)[0].replace(/1 0 0 1 [\d.]+ [\d.]+ cm\n?/g, ''),
    ) ?? [NaN, NaN, NaN, NaN];
    expect(Number(width) / Number(height)).toBeCloseTo(1.6, 1);
    expect(Number(x) || LEFT).toBe(LEFT);
  });

  it('moves a row to the next page as a whole', async () => {
    const paper = await open();
    const upright = await photo(600, 1000);
    const rows = Array.from({ length: 7 }, (_, row) => [
      { photo: upright, label: `then ${row}` },
      { photo: upright, label: `now ${row}` },
    ]);
    await paper.pairs(rows.map(([then, now]) => [then, now] as const));
    const lines = printedLines(await read(paper));
    for (const row of rows.keys()) {
      const [then, now] = ['then', 'now'].map((word) =>
        lines.find((line) => line.text === `${word} ${row}`)!,
      );
      expect([now.page, now.y]).toEqual([then.page, then.y]);
      expect(then.y).toBeGreaterThan(60);
    }
    // Three to a page.
    expect(lines.at(-1)!.page).toBe(3);
  });

  it('goes on over the next page where a list is longer than one', async () => {
    const paper = await open();
    const list = Array.from({ length: 95 }, (_, line) => `${line + 1} spoons`);
    await paper.pairs([
      [
        { text: list.join('\n'), label: 'Ana, Jan 2' },
        { text: 'All there', label: 'Ben, Dec 20' },
      ],
      [{ text: 'After it', label: 'Ana, Jan 3' }, undefined],
    ]);
    const lines = printedLines(await read(paper));
    expect(lines.filter(({ text }) => text.endsWith(' spoons')).map(({ text }) => text)).toEqual(
      list,
    );
    for (const { y } of lines) expect(y).toBeGreaterThan(60);
    const at = (text: string) => lines.find((line) => line.text === text)!;
    expect(at('Ana, Jan 2').page).toBe(3);
    expect(lines.filter(({ text }) => text === 'Ana, Jan 2')).toHaveLength(1);
    expect(at('All there').page).toBe(1);
    expect(at('Ben, Dec 20').page).toBe(1);
    expect(at('After it').page).toBe(3);
    expect(at('After it').y).toBeLessThan(at('Ana, Jan 2').y);
  });
});

it('puts what belongs to nothing beside it two to a row', async () => {
  const paper = await open();
  const wide = await photo(1000, 625);
  await paper.inTwos(['one', 'two', 'three'].map((label) => ({ photo: wide, label })));
  const lines = printedLines(await read(paper));
  const [one, two, three] = ['one', 'two', 'three'].map((label) =>
    lines.find(({ text }) => text === label)!,
  );
  expect([one.x, three.x]).toEqual([LEFT, LEFT]);
  expect(two.x).toBeGreaterThan((LEFT + RIGHT) / 2);
  expect(two.y).toBe(one.y);
  expect(three.y).toBeLessThan(one.y);
  await expect(paper.inTwos([])).resolves.toBeUndefined();
});

it('numbers every page', async () => {
  const paper = await open();
  paper.addPage();
  paper.foot('Maple Court 4B');
  const feet = printedLines(await read(paper)).filter(({ y }) => y === 36);
  expect(feet.map(({ page, text }) => `${page}: ${text}`)).toEqual([
    '1: Maple Court 4B',
    '1: 1 / 2',
    '2: Maple Court 4B',
    '2: 2 / 2',
  ]);
});
