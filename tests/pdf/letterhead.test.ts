import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { letterheadOf } from '@/lib/company/letterhead';
import { COLUMN_GAP, LEFT, Paper, RIGHT, STYLES, type Letterhead } from '@/lib/pdf/paper';
import { drawings, printedLines, type Line } from '../support/pdf';

const png = async (width: number, height: number) => ({
  body: await sharp({ create: { width, height, channels: 4, background: '#0f7a5f' } })
    .png()
    .toBuffer(),
  width,
  height,
});
const harbor: Letterhead = {
  name: 'Harbor Homes LLC',
  address: '9 Cedar Row\nSuite 2\nAustin, TX 78702',
  phone: '(512) 555-0188',
  email: 'office@harbor.example',
  logo: null,
};
const draw = async (letterhead: Letterhead) => {
  const paper = await Paper.open(
    { title: 'A letter', creator: 'Test', on: new Date('2026-12-26T09:30:00Z') },
    JSON.stringify({ ...letterhead, logo: null }),
  );
  paper.addPage();
  const top = paper.y;
  await paper.letterhead(letterhead);
  const { y } = paper;
  const pdf = await PDFDocument.load(await paper.pdf.save());
  const lines = printedLines(pdf);
  /** Pictures as they are drawn: how large, and where their lower left corner is. */
  const pictures = [...drawings(pdf)[0].matchAll(/q\n([^Q]*?)\/Image-\S+ Do/g)].map(([, steps]) => {
    const moves = [...steps.matchAll(/(\S+) 0 0 (\S+) (\S+) (\S+) cm/g)].map(([, ...at]) =>
      at.map(Number),
    );
    const [, , x, bottom] = moves.find(([a, , left]) => a === 1 && left)!;
    const [width, height] = moves.find(([a]) => a !== 1)!;
    return { x, bottom, width, height };
  });
  /** Lines that are drawn: where each begins and ends. */
  const rules = [...drawings(pdf)[0].matchAll(/(\S+) (\S+) m\n(\S+) (\S+) l\nS/g)].map(
    ([, ...at]) => at.map(Number),
  );
  const endOf = ({ text, x }: Line, style: keyof typeof STYLES) =>
    x + paper.widthOf(text, STYLES[style]);
  return { top, y, lines, pictures, rules, endOf };
};

describe('the top of a company’s letters', () => {
  it('has its name on the left and how to reach it on the right', async () => {
    const { top, y, lines, pictures, rules, endOf } = await draw(harbor);
    expect(pictures).toEqual([]);
    expect(lines.map(({ text }) => text)).toEqual([
      ...['Harbor Homes LLC', '9 Cedar Row', 'Suite 2', 'Austin, TX 78702'],
      ...['(512) 555-0188', 'office@harbor.example'],
    ]);
    const [name, ...contact] = lines;
    expect(name.x).toBe(LEFT);
    for (const line of contact) expect(endOf(line, 'small')).toBeCloseTo(RIGHT, 1);
    // Both sides begin on the same line, and each line goes under the one before.
    expect(contact[0].y).toBeCloseTo(name.y, 1);
    const heights = contact.map((line) => line.y);
    expect(heights).toEqual(heights.toSorted((a, b) => b - a));
    expect(y).toBeLessThan(heights.at(-1)!);
    expect(top - y).toBeLessThan(110);
    // A line over the whole width goes below, and the letter begins under it.
    expect(rules).toEqual([[LEFT, y, RIGHT, y]]);
  });

  it('has the logo in the place of the name, which goes on the right', async () => {
    const { top, lines, pictures, endOf } = await draw({ ...harbor, logo: await png(600, 100) });
    expect(lines[0].text).toBe('Harbor Homes LLC');
    expect(endOf(lines[0], 'strong')).toBeCloseTo(RIGHT, 1);
    const [logo] = pictures;
    expect(logo).toMatchObject({ x: LEFT, width: 170, height: 28 });
    expect(logo.bottom + logo.height).toBeLessThanOrEqual(top);
    const [square] = (await draw({ ...harbor, logo: await png(240, 240) })).pictures;
    expect(square).toMatchObject({ x: LEFT, width: 44, height: 44 });
  });

  it('keeps off the logo, however much there is to say', async () => {
    const name = 'Harbor Homes and Gardens '.repeat(6).trim();
    // So long that it fills every line it has.
    const email = `${'office'.repeat(16)}@harbor.example`;
    const { lines, pictures } = await draw({ ...harbor, name, email, logo: await png(600, 100) });
    expect(lines.length).toBeGreaterThan(7);
    const begins = Math.min(...lines.map(({ x }) => x));
    expect(begins).toBeGreaterThanOrEqual(LEFT + pictures[0].width + COLUMN_GAP - 0.1);
    // It has all the room there is.
    expect(begins).toBeLessThan(LEFT + pictures[0].width + COLUMN_GAP + 8);
  });

  it('is as low as what it has to say', async () => {
    const height = async (said: Partial<Letterhead>) => {
      const { top, y } = await draw({ ...harbor, ...said });
      return top - y;
    };
    const only = { address: null, phone: null };
    const short = await height(only);
    expect(short).toBeLessThan(await height({}));
    // A logo needs its own room where little is written beside it.
    expect(await height({ ...only, logo: await png(240, 240) })).toBeGreaterThan(short);
  });

  it('breaks a long name rather than running into the address', async () => {
    const name = 'The Harbor and Cedar Row Residential Property Management Company of Austin';
    const { lines, endOf } = await draw({ ...harbor, name });
    const first = lines.findIndex(({ text }) => text === '9 Cedar Row');
    expect(first).toBeGreaterThan(1);
    expect(
      lines
        .slice(0, first)
        .map(({ text }) => text.trim())
        .join(' '),
    ).toBe(name);
    for (const line of lines.slice(0, first)) {
      expect(line.x).toBe(LEFT);
      expect(endOf(line, 'heading')).toBeLessThan((LEFT + RIGHT) / 2);
    }
  });
});

describe('what is on it', () => {
  const row = { ...harbor, logo: { storageKey: 'org/a/logo/one.png', width: 600, height: 100 } };
  const read = (said: object, get: () => Promise<{ body: Uint8Array } | null>) =>
    letterheadOf('org', {
      client: {
        organization: { findUniqueOrThrow: async () => ({ ...row, ...said }) },
      } as never,
      storage: { get: get as never },
    });
  const body = new Uint8Array([1]);

  it('is what the company says, as the fonts can write it', async () => {
    expect(await read({ name: 'Harbor 🔥 Homes' }, async () => ({ body }))).toEqual({
      ...harbor,
      name: 'Harbor \ufffd Homes',
      logo: { body, width: 600, height: 100 },
    });
  });

  it('is no logo rather than no letter where its file can’t be read', async () => {
    const lost = { ...harbor, logo: null };
    expect(await read({}, async () => null)).toEqual(lost);
    expect(await read({}, () => Promise.reject(new Error('offline')))).toEqual(lost);
    const { address, phone, email } = { address: null, phone: null, email: null };
    // They have one, so the letter is theirs.
    expect(await read({ address, phone, email }, async () => null)).toMatchObject({
      name: 'Harbor Homes LLC',
    });
  });

  it('is nothing for one that has only a name', async () => {
    const none = { address: null, phone: null, email: null, logo: null };
    expect(await read(none, async () => ({ body }))).toBeNull();
  });
});
