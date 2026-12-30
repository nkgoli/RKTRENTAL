import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Entry } from '@/lib/condition/core';
import { conditionPdf } from '@/lib/condition/pdf';
import type { WebPicture } from '@/lib/storage/pictures';
import { company } from '../support/company';
import { drawings, printedLines, printedText } from '../support/pdf';

vi.mock('@/lib/db/client', () => ({ db: {} }));

const NOW = new Date('2026-12-26T09:30:00Z');
let picture: WebPicture;
beforeAll(async () => {
  const { data, info } = await sharp({
    create: { width: 500, height: 312, channels: 3, background: '#fc8' },
  })
    .jpeg()
    .toBuffer({ resolveWithObject: true });
  picture = { body: data, width: info.width, height: info.height };
});

let count = 0;
const entry = (over: Partial<Entry>): Entry => ({
  id: `entry-${count++}`,
  by: 'Jordan Mills',
  side: 'LANDLORD',
  on: '2026-01-02T15:00:00.000Z',
  edited: null,
  mine: false,
  text: null,
  photo: null,
  ...over,
});
const room = (name: string, entries: Entry[], before: Entry[] = []) => ({
  id: name,
  name,
  entries,
  before,
});
const content = (over: Partial<Parameters<typeof conditionPdf>[0]> = {}) => ({
  at: 'MOVE_IN' as const,
  home: 'Maple Court 4B',
  address: 'Maple Court, 214 Maple Ave, Unit 4B, Austin, TX 78704',
  landlord: 'Harbor Homes LLC',
  tenants: ['Alex Rivera', 'Zoë García'],
  day: '2026-01-01',
  report: { rooms: [], confirmed: { LANDLORD: null, TENANT: null } },
  ...over,
});
const write = async (
  over: Partial<Parameters<typeof conditionPdf>[0]>,
  photos: Record<string, WebPicture> = {},
) => PDFDocument.load(await conditionPdf(content(over), new Map(Object.entries(photos)), NOW));
const images = (pdf: PDFDocument) =>
  drawings(pdf).flatMap((page) => page.match(/\/Image\S* Do/g) ?? []).length;

describe('a condition report as a PDF', () => {
  it('says which home it is about, and lists each room with who saw what when', async () => {
    const pdf = await write(
      {
        report: {
          rooms: [
            room('Kitchen', [
              entry({ text: 'Small chip in the counter', by: 'Alex Rivera', side: 'TENANT' }),
              entry({ photo: 'photo-1' }),
              entry({ photo: 'photo-2', on: '2026-01-03T15:00:00.000Z' }),
            ]),
            room('Bathroom', []),
          ],
          confirmed: { LANDLORD: null, TENANT: null },
        },
      },
      { 'photo-1': picture, 'photo-2': picture },
    );
    expect(pdf.getTitle()).toBe('Move-in condition, Maple Court 4B');
    expect(pdf.getCreationDate()).toEqual(NOW);
    const text = printedText(pdf);
    for (const words of [
      'Move-in condition',
      'Maple Court, 214 Maple Ave, Unit 4B, Austin, TX 78704',
      'January 1, 2026',
      'Harbor Homes LLC',
      'Alex Rivera and Zoë García',
      'Small chip in the counter Alex Rivera, Jan 2, 2026',
      'Jordan Mills, Jan 3, 2026',
      'Bathroom Nothing added',
    ])
      expect(text).toContain(words);
    expect(images(pdf)).toBe(2);
    // Photos first, two to a row; what was written comes under them.
    const lines = printedLines(pdf);
    const y = (words: string) => lines.find((line) => line.text === words)!.y;
    expect(y('Jordan Mills, Jan 2, 2026')).toBe(y('Jordan Mills, Jan 3, 2026'));
    expect(y('Small chip in the counter')).toBeLessThan(y('Jordan Mills, Jan 2, 2026'));
  });

  it('puts the end of a stay beside its beginning', async () => {
    const pdf = await write(
      {
        at: 'MOVE_OUT',
        day: '2026-12-31',
        report: {
          rooms: [
            room(
              'Kitchen',
              [entry({ text: 'Oven cleaned', on: '2026-12-20T15:00:00.000Z' })],
              [entry({ photo: 'photo-1' }), entry({ text: 'Small chip' })],
            ),
            room('Entry', [entry({ text: 'Key is missing' })]),
          ],
          confirmed: { LANDLORD: null, TENANT: null },
        },
      },
      { 'photo-1': picture },
    );
    const lines = printedLines(pdf);
    const all = (words: string) => lines.filter((line) => line.text === words);
    const [then, now] = [all('Move-in')[0], all('Move-out').find(({ size }) => size > 9)!];
    expect(then.y).toBe(now.y);
    const [cleaned] = all('Oven cleaned');
    expect(cleaned.x).toBe(now.x);
    expect(all('Small chip')[0].x).toBe(then.x);
    // Nobody wrote anything down about the entry as they moved in.
    const [nothing] = all('Nothing added');
    expect(nothing.x).toBe(then.x);
    expect(nothing.y).toBeCloseTo(all('Key is missing')[0].y, -1);
    expect(images(pdf)).toBe(1);
  });

  it('begins with the company that wrote it down', async () => {
    const letterhead = { ...company('Harbor Homes', { phone: '(512) 555-0188' }), logo: null };
    const words = async (given?: { letterhead: typeof letterhead }) =>
      printedText(await PDFDocument.load(await conditionPdf(content(), new Map(), NOW, given)));
    const plain = await words();
    expect(plain.startsWith('Move-in condition')).toBe(true);
    expect(await words({ letterhead })).toBe(`Harbor Homes (512) 555-0188 ${plain}`);
  });

  it('has the days of whoever reads it, as on the screen', async () => {
    // Half past nine on the evening before in Chicago.
    const evening = '2026-01-03T03:30:00.000Z';
    const chip = entry({ text: 'Small chip', on: evening, edited: '2026-01-05T04:00:00.000Z' });
    const words = async (zone?: string, signed = evening) => {
      const paper = { by: 'Jordan Mills', on: evening };
      const report = {
        rooms: [room('Kitchen', [chip])],
        confirmed: { LANDLORD: null, TENANT: { on: signed, by: 'Alex Rivera', paper } },
      };
      const body = await conditionPdf(content({ report }), new Map(), NOW, { zone });
      return printedText(await PDFDocument.load(body));
    };
    const theirs = await words('America/Chicago');
    expect(theirs).toContain('Jordan Mills, Jan 2, 2026, edited Jan 4, 2026');
    expect(theirs).toContain('Tenant, on paper, January 2, 2026');
    // Until a browser has said where it is, days go by UTC, as they do everywhere.
    const plain = await words();
    expect(plain).toContain('Jordan Mills, Jan 3, 2026, edited Jan 5, 2026');
    expect(plain).toContain('Tenant, on paper, January 3, 2026');
    // The moment itself is the same for everybody.
    for (const text of [theirs, plain]) expect(text).toContain('January 3, 2026, 03:30:00 UTC');
    // A day that was typed is that day everywhere, even where it is the next one by then.
    const typed = '2026-01-02T12:00:00.000Z';
    for (const zone of ['Pacific/Auckland', 'America/Chicago', undefined])
      expect(await words(zone, typed)).toContain('Tenant, on paper, January 2, 2026');
  });

  it('names who confirmed it, and leaves a line for whoever has not', async () => {
    const landlord = { by: 'Jordan Mills', on: '2026-01-02T18:20:00.000Z' };
    const half = printedText(
      await write({ report: { rooms: [], confirmed: { LANDLORD: landlord, TENANT: null } } }),
    );
    expect(half).toContain('Signatures Jordan Mills Landlord, January 2, 2026, 18:20:00 UTC');
    expect(half).toContain('Tenant Date');
    const both = printedText(
      await write({
        report: {
          rooms: [],
          confirmed: { LANDLORD: landlord, TENANT: { by: 'Alex Rivera', on: landlord.on } },
        },
      }),
    );
    expect(both).toContain('Confirmed Jordan Mills');
    expect(both).toContain('Alex Rivera Tenant, January 2, 2026, 18:20:00 UTC');
    expect(both).not.toMatch(/Signatures|Date$/);
  });

  it('says that somebody signed it on paper, and who wrote that down', async () => {
    const paper = { by: 'Jordan Mills', on: '2026-01-05T18:20:00.000Z' };
    const report = (LANDLORD: { by: string; on: string } | null) => ({
      rooms: [],
      confirmed: {
        LANDLORD,
        TENANT: { by: 'Alex Rivera and Zoë García', on: '2026-01-02T12:00:00.000Z', paper },
      },
    });
    const half = await write({ report: report(null) });
    expect(printedText(half)).toMatch(/^.*Signatures Landlord Date.*$/s);
    const both = printedText(await write({ report: report(paper) }));
    expect(both).toContain('Confirmed Jordan Mills Landlord, January 5, 2026, 18:20:00 UTC');
    expect(both).toContain(
      'Alex Rivera and Zoë García Tenant, on paper, January 2, 2026 Recorded by Jordan Mills, January 5, 2026, 18:20:00 UTC',
    );
    // Both begin at the same height.
    const lines = printedLines(half);
    const [name] = lines.filter(({ text }) => text === 'Alex Rivera and Zoë García').slice(-1);
    const [recorded] = lines.filter(({ text }) => text.startsWith('Recorded by'));
    expect(recorded.x).toBe(name.x);
    expect(recorded.y).toBeLessThan(name.y);
  });

  it('says when a note was put right', async () => {
    const text = printedText(
      await write({
        report: {
          rooms: [
            room('Kitchen', [entry({ text: 'Large chip', edited: '2026-01-04T15:00:00.000Z' })]),
          ],
          confirmed: { LANDLORD: null, TENANT: null },
        },
      }),
    );
    expect(text).toContain('Large chip Jordan Mills, Jan 2, 2026, edited Jan 4, 2026');
  });

  it('says so when a photo can’t be opened, and writes what the fonts have', async () => {
    const text = printedText(
      await write({
        day: null,
        report: {
          rooms: [room('Kitchen', [entry({ photo: 'gone' }), entry({ text: 'Oven 🔥 broken' })])],
          confirmed: { LANDLORD: null, TENANT: null },
        },
      }),
    );
    expect(text).toContain('This photo can’t be opened. Jordan Mills, Jan 2, 2026');
    expect(text).toContain('Oven \ufffd broken');
    expect(text).not.toContain('Move-in Landlord');
  });
});
