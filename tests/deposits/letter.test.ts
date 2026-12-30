import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { letterPdf, type Letter } from '@/lib/deposits/letter';
import type { Statement } from '@/lib/deposits/core';
import { LEFT, RIGHT } from '@/lib/pdf/paper';
import { company } from '../support/company';
import { FOOTER, printedLines, printedText, type Line } from '../support/pdf';

const statement = (over: Partial<Statement> = {}): Statement => ({
  version: 1,
  home: 'Maple Court 4B',
  address: 'Maple Court, 1 Maple St, Unit 4B, Miami, FL 33101',
  tenants: ['Alex Rivera', 'Sam Reed'],
  landlord: 'Harbor Homes',
  replyTo: '9 Cedar Row\nMiami, FL 33102',
  sendTo: '14 Elm St\nTampa, FL 33601',
  from: '2026-01-01',
  until: '2026-12-31',
  held: [
    { name: 'Security deposit', cents: 150_000, of: 185_000 },
    { name: 'Paid ahead', cents: 20_000 },
  ],
  unpaid: [{ name: 'December rent', cents: 100_000, due: '2026-12-01' }],
  inHand: 170_000,
  owing: 124_000,
  back: 46_000,
  short: 0,
  kept: 124_000,
  deductions: [{ id: 'd1', what: 'New glass', cents: 24_000, room: 'Kitchen' }],
  paid: null,
  ...over,
});
const letter = async ({ statement: given, ...over }: Partial<Letter> = {}) => {
  const body = await letterPdf({
    statement: given ?? statement(),
    state: 'TX',
    on: new Date('2027-01-04T15:00:00Z'),
    rooms: [],
    receipts: [],
    ...over,
  });
  const pdf = await PDFDocument.load(body);
  const lines = printedLines(pdf);
  return {
    ...{ pdf, lines, text: printedText(pdf) },
    at: (text: string) => lines.find((line) => line.text === text)!,
  };
};
const photo = async () => ({
  body: await sharp({ create: { width: 400, height: 300, channels: 3, background: '#8ad' } })
    .jpeg()
    .toBuffer(),
  width: 400,
  height: 300,
});

describe('the letter', () => {
  it('says who writes to whom, how the money stood, and what is left of it', async () => {
    const { pdf, text, at } = await letter();
    expect(pdf.getTitle()).toBe('Deposit statement, Maple Court 4B');
    expect(text).toBe(
      [
        'Harbor Homes January 4, 2027 9 Cedar Row Miami, FL 33102',
        'Alex Rivera Sam Reed 14 Elm St Tampa, FL 33601',
        'Deposit statement',
        'Home Maple Court, 1 Maple St, Unit 4B, Miami, FL 33101',
        'Lived there January 1, 2026 to December 31, 2026',
        'To return $460.00',
        'Held Security deposit of $1,850.00 $1,500.00 Paid ahead $200.00 Total $1,700.00',
        'Unpaid December rent Due December 1, 2026 $1,000.00',
        'Deductions New glass Kitchen $240.00',
        'To return $460.00',
        'Harbor Homes Date',
      ].join(' '),
    );
    // The date stands across from who writes, the amounts under each other.
    expect(at('January 4, 2027').y).toBe(at('Harbor Homes').y);
    expect(at('January 4, 2027').x).toBeGreaterThan((LEFT + RIGHT) / 2);
    expect(at('$1,000.00').x).toBeCloseTo(at('$1,500.00').x, 1);
  });

  it('goes to the home they left when nobody knows better, and says how it was paid', async () => {
    const paid = { with: 'CHECK' as const, checkNumber: '1042', on: '2027-01-04' };
    const { text } = await letter({
      statement: statement({ sendTo: null, replyTo: null, paid }),
    });
    expect(text).toContain(
      'Harbor Homes January 4, 2027 Alex Rivera Sam Reed Maple Court, 1 Maple St, Unit 4B, Miami, FL',
    );
    expect(text).toContain('Returned to you $460.00, Check 1042, January 4, 2027');
  });

  it('is short when there is little to say', async () => {
    const { pdf, text } = await letter({
      statement: statement({
        ...{ held: [{ name: 'Security deposit', cents: 5_000 }], inHand: 5_000 },
        ...{ unpaid: [], owing: 20_000, back: 0, short: 15_000, kept: 5_000 },
        deductions: [{ id: 'd1', what: 'New glass', cents: 20_000, room: null }],
      }),
    });
    expect(pdf.getPageCount()).toBe(1);
    expect(text).toContain('Still owed $150.00 Held Security deposit $50.00 Deductions');
    expect(text).not.toContain('Unpaid');
    // One line needs no sum.
    expect(text).not.toContain('Total');
  });
});

describe('the letter of a company with details of its own', () => {
  const letterhead = {
    ...company('Harbor Homes', { address: '9 Cedar Row,\nMiami, FL 33102', phone: '305 555 0188' }),
    logo: null,
  };
  const COMPANY = 'Harbor Homes 9 Cedar Row, Miami, FL 33102 305 555 0188';
  const TENANTS = 'Alex Rivera Sam Reed 14 Elm St Tampa, FL 33601 Deposit statement';

  it('has the letterhead in place of who writes', async () => {
    const { text, lines, at } = await letter({ letterhead });
    expect(text.startsWith(`${COMPANY} January 4, 2027 ${TENANTS}`)).toBe(true);
    // The date stands across from whom it goes to.
    expect(at('January 4, 2027').y).toBe(at('Alex Rivera').y);
    expect(at('January 4, 2027').y).toBeLessThan(at('305 555 0188').y);
    // They sign it with their name as before.
    expect(lines.filter(({ text }) => text === 'Harbor Homes')).toHaveLength(2);
  });

  it('still says who writes where that is somebody else, or somewhere else', async () => {
    const from = async (over: Partial<Statement>) =>
      (await letter({ letterhead, statement: statement(over) })).text;
    expect(await from({ landlord: 'Cedar Holdings LLC' })).toContain(
      `${COMPANY} Cedar Holdings LLC January 4, 2027 9 Cedar Row Miami, FL 33102 ${TENANTS}`,
    );
    expect(await from({ replyTo: 'PO Box 9\nMiami, FL 33102' })).toContain(
      `${COMPANY} Harbor Homes January 4, 2027 PO Box 9 Miami, FL 33102 ${TENANTS}`,
    );
    // Nothing was said about where to answer: the letterhead says it.
    expect(await from({ replyTo: null })).toContain(`${COMPANY} January 4, 2027 ${TENANTS}`);
  });
});

describe('what the landlord adds', () => {
  it('stands under the sum, line by line', async () => {
    const note = 'Check 1042 is for Alex.\nCheck 1043 is for Sam, who left “early”.';
    const { text, at } = await letter({ statement: statement({ note }) });
    expect(text).toMatch(
      /To return \$460\.00 Check 1042 is for Alex\. Check 1043 is for Sam, who left “early”\. Harbor Homes Date$/,
    );
    const [first, second] = note.split('\n').map(at);
    expect([first.x, second.x]).toEqual([LEFT, LEFT]);
    expect(first.y).toBeGreaterThan(second.y);
  });

  it('comes before the words of the law', async () => {
    const { text } = await letter({ state: 'FL', statement: statement({ note: 'Thank you.' }) });
    expect(text).toContain('To return $460.00 Thank you. This is a notice of my intention');
  });
});

describe('one that went out before it was written down', () => {
  it('has the day it went out, and says when it was written down', async () => {
    const foot = (lines: Line[]) => lines.find(({ y }) => y === FOOTER)!.text;
    const { pdf, lines, at } = await letter({ sentOn: new Date('2026-12-20T00:00:00Z') });
    expect(at('December 20, 2026').y).toBe(at('Harbor Homes').y);
    expect(foot(lines)).toBe('Maple Court 4B  ·  Deposit statement  ·  Recorded January 4, 2027');
    // The file itself is as old as it is.
    expect(pdf.getCreationDate()).toEqual(new Date('2027-01-04T15:00:00Z'));
    expect(foot((await letter()).lines)).toBe('Maple Court 4B  ·  Deposit statement');
  });
});

describe('one that is written in the evening', () => {
  it('has the date it is there', async () => {
    // Half past nine in Chicago, where it is still the 4th.
    const evening = { on: new Date('2027-01-05T03:30:00Z'), zone: 'America/Chicago' };
    const { text, at, pdf } = await letter(evening);
    expect(at('January 4, 2027').y).toBe(at('Harbor Homes').y);
    expect(text).not.toContain('January 5');
    expect(pdf.getCreationDate()).toEqual(evening.on);
    const late = await letter({ ...evening, sentOn: new Date('2026-12-20T00:00:00Z') });
    expect(late.lines.find(({ y }) => y === FOOTER)!.text).toMatch(/Recorded January 4, 2027$/);
  });
});

describe('what went back before', () => {
  it('comes off what is held', async () => {
    const { text, at } = await letter({
      statement: statement({
        held: [
          { name: 'Security deposit', cents: 170_000 },
          { name: 'Given back before', cents: -20_000 },
        ],
        ...{ inHand: 150_000, back: 26_000 },
      }),
    });
    expect(text).toContain(
      'Held Security deposit $1,700.00 Given back before –$200.00 Total $1,500.00',
    );
    expect(at('–$200.00').x).toBeGreaterThan(at('$1,700.00').x);
  });
});

describe('what a state wants in it', () => {
  const FLORIDA = 'This is a notice of my intention to impose a claim';
  it('is there when something is kept, and only then', async () => {
    const claim = await letter({ state: 'FL' });
    expect(claim.text).toContain(FLORIDA);
    expect(claim.text).toContain('in the amount of $1,240.00 upon your security deposit');
    expect(claim.text).toContain('must be sent to 9 Cedar Row, Miami, FL 33102.');
    const all = statement({
      ...{ unpaid: [], deductions: [], owing: 0, kept: 0, back: 170_000 },
    });
    for (const state of ['FL', 'MI', 'MA']) {
      const { text } = await letter({ state, statement: all });
      expect(text).toMatch(/To return \$1,700\.00 Harbor Homes Date$/);
    }
  });

  it('stands out in Michigan by four points from all the rest', async () => {
    const { lines } = await letter({ state: 'MI' });
    const first = lines.findIndex(({ text }) => text.startsWith('You must respond to this notice'));
    const words = lines.slice(first, lines.findIndex(({ text }) => text.endsWith('damages.')) + 1);
    expect(words.map(({ text }) => text).join('')).toMatch(/within 7 days after receipt of same/);
    const bold = lines.find(({ text }) => text === 'Alex Rivera')!.font;
    for (const { font, size } of words) {
      expect(font).toBe(bold);
      expect(size).toBeGreaterThanOrEqual(12);
    }
    const body = lines.find(({ text }) => text === '14 Elm St')!.size;
    expect(words[0].size - body).toBeGreaterThanOrEqual(4);
  });

  it('is an oath above the signature in Massachusetts', async () => {
    const { text, at, lines } = await letter({ state: 'MA' });
    expect(text).toMatch(/Signed under the pains and penalties of perjury\. Harbor Homes Date$/);
    const sworn = at('Signed under the pains and penalties of perjury.');
    const name = lines.findLast(({ text }) => text === 'Harbor Homes')!;
    // Room for a hand between them, on the same page.
    expect(name.page).toBe(sworn.page);
    expect(sworn.y - name.y).toBeGreaterThan(40);
  });

  it('keeps the oath with its signature when the list is long', async () => {
    for (const count of [14, 16, 18, 20, 22, 24, 26]) {
      const deductions = Array.from({ length: count }, (_, index) => ({
        ...{ id: `d${index}`, what: `Thing ${index + 1}`, cents: 100, room: null },
      }));
      const { lines, at } = await letter({ state: 'MA', statement: statement({ deductions }) });
      const sworn = at('Signed under the pains and penalties of perjury.');
      const name = lines.findLast(({ text }) => text === 'Harbor Homes')!;
      expect(name.page).toBe(sworn.page);
      for (const { y } of lines.filter((line) => line.text && line.y !== FOOTER))
        expect(y).toBeGreaterThan(60);
    }
  });
});

describe('what shows why', () => {
  it('has each room as it was then and now, or only now', async () => {
    const picture = await photo();
    const { text, at } = await letter({
      rooms: [
        {
          name: 'Kitchen',
          then: [{ photo: picture, label: 'Alex Rivera, January 2, 2026' }],
          now: [{ text: 'Cracked 🔨', label: 'Jordan Mills, December 31, 2026' }],
        },
        {
          name: 'Bathroom',
          then: [],
          now: [
            { photo: picture, label: 'First' },
            { photo: picture, label: 'Second' },
            { photo: picture, label: 'Third' },
          ],
        },
        { name: 'Balcony', then: [], now: [] },
      ],
    });
    expect(text).toContain('Kitchen Move-in Move-out Alex Rivera, January 2, 2026');
    // What a printed page can't write leaves its mark.
    expect(text).toContain('Cracked \ufffd Jordan Mills, December 31, 2026');
    expect(text).toContain('Bathroom Move-out First Second Third');
    expect(text).not.toContain('Balcony');
    expect(at('Second').y).toBe(at('First').y);
    expect(at('Second').x).toBeGreaterThan((LEFT + RIGHT) / 2);
    expect(at('Third').x).toBe(LEFT);
  });

  it('has the receipts: photos in it, the pages of a PDF behind it, or at least their names', async () => {
    const bill = await PDFDocument.create();
    bill.addPage([300, 400]);
    bill.addPage([300, 400]);
    // It begins like a PDF, and has nothing in it.
    const damaged = await PDFDocument.load(new TextEncoder().encode('%PDF-1.4\n%%EOF\n'));
    const { pdf, text, lines } = await letter({
      receipts: [
        { name: 'Glazier.pdf', pages: await PDFDocument.load(await bill.save()) },
        { name: 'Shop.jpg', photo: await photo() },
        { name: 'Lost.pdf' },
        { name: 'Damaged.pdf', pages: damaged },
      ],
    });
    expect(text).toMatch(
      /Receipts Glazier\.pdf, attached Lost\.pdf, can’t be shown Damaged\.pdf, can’t be shown Shop\.jpg$/,
    );
    const widths = pdf.getPages().map((page) => page.getWidth());
    expect(widths.slice(-2)).toEqual([300, 300]);
    // Its own pages are counted, the ones behind it keep their look.
    const own = widths.length - 2;
    const feet = lines.filter(({ y }) => y === FOOTER).map((line) => line.text);
    expect(feet).toHaveLength(2 * own);
    expect(feet.at(-1)).toBe(`${own} / ${own}`);
  });
});
