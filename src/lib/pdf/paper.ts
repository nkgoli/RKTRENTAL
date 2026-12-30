import fontkit from '@pdf-lib/fontkit';
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  beginText,
  endText,
  rgb,
  setFillingColor,
  setFontAndSize,
  setTextMatrix,
  showText,
  type PDFFont,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import { fitted, type Company } from '@/lib/company/core';
import {
  loadFonts,
  otherScripts,
  runsFor,
  shape,
  textWidth,
  wrapText,
  type FontSource,
} from '@/lib/esign/pdf-text';
import { longDate } from '@/lib/lease-create/format';

/** What every PDF of the app is drawn with: signed leases, condition reports, deposit statements. */

type Font = FontSource & { font: PDFFont };
type Face = 'regular' | 'bold' | 'script';
export type Style = { size: number; leading: number; face?: Face; ink?: RGB };
export type Fact = { label: string; value: string };
export type FactsLook = { columns?: number; label?: Style; value?: Style; gap?: number };
/** A line of a table: what it is, a few words beside it, and how much. */
export type AmountRow = { label: string; when: string; amount: string; total?: boolean };
/** A JPEG, or some words, with a short line under it. */
export type Shown = { label: string } & (
  { photo: { body: Uint8Array; width: number; height: number } } | { text: string }
);

/** What stands on top of a company's letters: its words as `printable` gives them, and its logo as a PNG. */
export type Letterhead = Omit<Company, 'logo'> & {
  logo: { body: Uint8Array; width: number; height: number } | null;
};

/** The colors of the lease on screen (styles/globals.css): words, labels and lines. */
export const INK = rgb(22 / 255, 24 / 255, 29 / 255);
export const MUTED = rgb(91 / 255, 95 / 255, 105 / 255);
const RULE = rgb(229 / 255, 230 / 255, 234 / 255);

export const STYLES = {
  title: { size: 25, leading: 32, face: 'bold' },
  heading: { size: 14.5, leading: 20, face: 'bold' },
  strong: { size: 10.5, leading: 15.5, face: 'bold' },
  body: { size: 10.5, leading: 15.5 },
  /** Several states ask for their notices in 12-point type, some of them in bold. */
  notice: { size: 12, leading: 17.5 },
  label: { size: 8.5, leading: 13, ink: MUTED },
  small: { size: 9, leading: 13.5, ink: MUTED },
  /** The signature record holds many short values. */
  recordTitle: { size: 11.5, leading: 16, face: 'bold' },
  recordLabel: { size: 8, leading: 11.5, ink: MUTED },
  recordValue: { size: 9.5, leading: 13.5 },
  signature: { size: 24, leading: 30, face: 'script' },
} satisfies Record<string, Style>;

const PAGE = { width: 612, height: 792 };
export const LEFT = 64;
export const RIGHT = PAGE.width - LEFT;
const TOP = PAGE.height - 62;
const BOTTOM = 70;
export const COLUMN_GAP = 28;

/** A photo that stands upright takes no more than a quarter of the page. */
const PHOTO_HEIGHT = 190;
const LOGO = { width: 170, height: 44 };
/** From the top of a line down to the foot of its letters. */
const footOf = ({ leading }: Style) => leading * 0.72;

export const columnWidth = (columns: number) =>
  (RIGHT - LEFT - COLUMN_GAP * (columns - 1)) / columns;

/** "October 20, 2026, 10:02:00 UTC" */
export const stamp = (date: Date) => `${longDate(date)}, ${date.toISOString().slice(11, 19)} UTC`;

/**
 * What the fonts can write of something that was typed on a phone. Little pictures and the like leave a
 * mark, so that nobody thinks the text was complete.
 */
export async function printable<T>(value: T): Promise<T> {
  const { regular, others } = await loadFonts();
  const known = [regular, ...others];
  let text = '';
  for (const character of JSON.stringify(value)) {
    const point = character.codePointAt(0)!;
    // These only change the look of the one before them, or join two of them.
    const joins = /[\p{Mn}\p{Cf}\p{Emoji_Modifier}]/u.test(character);
    if (joins && text.endsWith(LEFT_OUT)) continue;
    if (known.some(({ characters }) => characters.has(point))) text += character;
    else if (!joins && !text.endsWith(LEFT_OUT)) text += LEFT_OUT;
  }
  return JSON.parse(text) as T;
}
const LEFT_OUT = '\ufffd';

export class Paper {
  /** How far down the current page the next line goes. */
  y = 0;
  private page!: PDFPage;
  private readonly pageFonts = new WeakMap<PDFPage, Map<PDFFont, PDFName>>();

  private constructor(
    readonly pdf: PDFDocument,
    private readonly faces: Record<Face, Font[]>,
  ) {}

  /** `text` holds every word that will be drawn: it decides which scripts need a font. */
  static async open(
    about: { title: string; creator: string; on: Date },
    text: string,
    { handwriting = false } = {},
  ): Promise<Paper> {
    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    pdf.setTitle(about.title, { showInWindowTitleBar: true });
    pdf.setLanguage('en-US');
    pdf.setAuthor('RocketRental');
    pdf.setCreator(about.creator);
    pdf.setCreationDate(about.on);
    pdf.setModificationDate(about.on);

    const sources = await loadFonts();
    // Full static fonts preserve composite glyphs and permit exact shaped-glyph positioning.
    const embed = async (source: FontSource): Promise<Font> => ({
      ...source,
      font: await pdf.embedFont(source.bytes, { subset: false }),
    });
    const regular = await embed(sources.regular);
    const bold = await embed(sources.bold);
    const script = handwriting ? await embed(sources.script) : regular;
    const others: Font[] = [];
    for (const source of otherScripts(text, sources)) others.push(await embed(source));
    return new Paper(pdf, {
      regular: [regular, ...others],
      bold: [bold, regular, ...others],
      script: [script, regular, ...others],
    });
  }

  /** Whether the handwriting has every letter of this name. */
  hasHand(name: string) {
    const [script] = this.faces.script;
    return [...name].every((letter) => script.characters.has(letter.codePointAt(0)!));
  }

  private fontName(font: PDFFont) {
    const names = this.pageFonts.get(this.page) ?? new Map<PDFFont, PDFName>();
    this.pageFonts.set(this.page, names);
    const name = names.get(font) ?? this.page.node.newFontDictionary(font.name, font.ref);
    names.set(font, name);
    return name;
  }

  /** One line of text, with its baseline at `at`. */
  draw(text: string, x: number, at: number, { size, face = 'regular', ink = INK }: Style) {
    const { page, pdf } = this;
    // ActualText retains logical Unicode ordering for assistive readers and copied text.
    page.pushOperators(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
        PDFName.of('Span'),
        pdf.context.obj({ ActualText: PDFHexString.fromText(text) }).toString(),
      ]),
    );
    for (const run of runsFor(text, this.faces[face])) {
      const shaped = shape(run);
      const scale = size / run.font.source.unitsPerEm;
      page.pushOperators(
        beginText(),
        setFontAndSize(this.fontName(run.font.font), size),
        setFillingColor(ink),
      );
      for (const [index, glyph] of shaped.glyphs.entries()) {
        const position = shaped.positions[index];
        page.pushOperators(
          setTextMatrix(1, 0, 0, 1, x + position.xOffset * scale, at + position.yOffset * scale),
          showText(PDFHexString.of(glyph.id.toString(16).padStart(4, '0').toUpperCase())),
        );
        x += position.xAdvance * scale;
      }
      page.pushOperators(endText());
    }
    page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
  }

  widthOf(text: string, style: Style) {
    return textWidth(text, style.size, this.faces[style.face ?? 'regular']);
  }

  wrap(text: string, width: number, style: Style) {
    return wrapText(text, width, style.size, this.faces[style.face ?? 'regular']);
  }

  /** Breaks a short value into lines of about the same length, so no word is left alone. */
  private balance(text: string, width: number, style: Style) {
    let lines = this.wrap(text, width, style);
    if (lines.length === 1) return lines;
    for (let narrower = width * 0.95; narrower > width / 2; narrower *= 0.95) {
      const next = this.wrap(text, narrower, style);
      if (next.length > lines.length) break;
      lines = next;
    }
    return lines;
  }

  rule(at: number, from = LEFT, to = RIGHT, color = RULE, thickness = 0.75) {
    this.page.drawLine({ start: { x: from, y: at }, end: { x: to, y: at }, thickness, color });
  }

  addPage() {
    this.page = this.pdf.addPage([PAGE.width, PAGE.height]);
    this.y = TOP;
  }

  /** Moves to a new page unless this much still fits on the current one. */
  room(height: number) {
    if (this.y - height < BOTTOM) this.addPage();
  }

  /** Lines from the top down; `y` ends up under the last one. */
  lines(text: string[], x: number, style: Style) {
    for (const [index, line] of text.entries()) {
      // The last line of a paragraph never starts a page alone.
      this.room(style.leading * (index === text.length - 2 ? 2 : 1));
      this.y -= style.leading;
      this.draw(line, x, this.y + style.leading * 0.28, style);
    }
  }

  /** Text over the whole width. */
  text(text: string, style: Style = STYLES.body) {
    this.lines(this.wrap(text, RIGHT - LEFT, style), LEFT, style);
  }

  /** Text that ends at the right edge, no wider than `width`. */
  ending(text: string, style: Style = STYLES.body, width = RIGHT - LEFT) {
    for (const line of this.wrap(text, width, style).map((words) => words.trimEnd()))
      this.lines([line], RIGHT - this.widthOf(line, style), style);
  }

  /** Text that ends at the right edge, across from what is on the left. That goes on where it was. */
  across(text: string, style: Style = STYLES.body, y = this.y) {
    const under = this.y;
    this.y = y;
    this.ending(text, style);
    this.y = under;
  }

  /** The company's logo, or else its name. On the right is how to reach it, and a line goes below. */
  async letterhead({ name, address, phone, email, logo }: Letterhead) {
    const { heading, strong, small } = STYLES;
    const top = this.y;
    let width: number;
    if (logo) {
      const size = fitted(logo, LOGO);
      // It begins as high as the letters beside it.
      this.y -= size.height + 4;
      const image = await this.pdf.embedPng(logo.body);
      this.page.drawImage(image, { x: LEFT, y: this.y, ...size });
      width = size.width;
    } else {
      const names = this.wrap(name, columnWidth(2), heading);
      this.lines(names, LEFT, heading);
      width = Math.max(...names.map((line) => this.widthOf(line, heading)));
    }
    const under = this.y;
    // The first lines stand on one line, whatever their size.
    this.y = logo ? top : top - footOf(heading) + footOf(small);
    const room = RIGHT - LEFT - COLUMN_GAP - width;
    if (logo) this.ending(name, strong, room);
    for (const line of [...(address?.split('\n') ?? []), phone, email])
      if (line) this.ending(line, small, room);
    this.y = Math.min(under, this.y) - 14;
    this.rule(this.y);
  }

  heading(text: string, follows: number, style: Style = STYLES.heading, above = 22) {
    const titles = this.balance(text, RIGHT - LEFT, style);
    this.y -= above;
    this.room(style.leading * titles.length + follows);
    this.lines(titles, LEFT, style);
    this.y -= style.leading * 0.3;
  }

  /** Labels over their values, two to a row. A long value takes a row of its own. */
  facts(
    items: Fact[],
    { columns = 2, label = STYLES.label, value = STYLES.body, gap = 9 }: FactsLook = {},
  ) {
    const cell = (item: Fact, width: number) => ({
      labels: this.wrap(item.label, width, label),
      values: this.balance(item.value, width, value),
    });
    const heightOf = ({ labels, values }: ReturnType<typeof cell>) =>
      labels.length * label.leading + values.length * value.leading;
    const width = columnWidth(columns);
    const rows: Fact[][] = [];
    for (const item of items.filter((fact) => fact.value)) {
      const row = rows.at(-1);
      const long = cell(item, width).values.length > 5;
      if (row && row.length < columns && !long && cell(row[0], width).values.length <= 5)
        row.push(item);
      else rows.push([item]);
    }
    for (const row of rows) {
      if (row.length === 1) {
        const only = cell(row[0], cell(row[0], width).values.length > 5 ? RIGHT - LEFT : width);
        this.room(Math.min(heightOf(only), label.leading + value.leading * 2));
        this.lines(only.labels, LEFT, label);
        this.lines(only.values, LEFT, value);
        this.y -= gap;
        continue;
      }
      const cells = row.map((item) => cell(item, width));
      const height = Math.max(...cells.map(heightOf));
      this.room(height);
      const top = this.y;
      for (const [index, { labels, values }] of cells.entries()) {
        this.y = top;
        this.lines(labels, LEFT + index * (width + COLUMN_GAP), label);
        this.lines(values, LEFT + index * (width + COLUMN_GAP), value);
      }
      this.y = top - height - gap;
    }
  }

  /** A table of amounts, the last ones in bold where they add up the others. */
  amounts(rows: AmountRow[]) {
    for (const [index, row] of rows.entries()) {
      const style = row.total ? STYLES.strong : STYLES.body;
      const muted = row.total ? style : { ...style, ink: MUTED };
      const names = this.wrap(row.label, 190, style);
      const when = this.wrap(row.when, 170, muted);
      const height = style.leading * Math.max(names.length, when.length) + 9;
      this.room(height);
      if (index) this.rule(this.y);
      const top = this.y;
      this.y -= 4;
      this.lines(names, LEFT, style);
      this.y = top - 4;
      this.lines(when, LEFT + 204, muted);
      this.y = top - 4;
      this.lines([row.amount], RIGHT - this.widthOf(row.amount, style), style);
      this.y = top - height;
    }
  }

  /**
   * Photos and words in two columns. What stands beside each other begins at the same height and stays
   * on one page. Only a list that is longer than a page goes on over the next one.
   */
  async pairs(rows: readonly (readonly [Shown | undefined, Shown | undefined])[]) {
    const { body, label } = STYLES;
    const width = columnWidth(2);
    const most = Math.floor((TOP - BOTTOM - label.leading) / body.leading);
    const cellsOf = ([left, right]: (typeof rows)[number]) => {
      const cells = [left, right].map((shown) => {
        if (!shown) return [];
        if ('photo' in shown) {
          const { photo } = shown;
          const scale = Math.min(width / photo.width, PHOTO_HEIGHT / photo.height);
          return [{ photo, scale, height: photo.height * scale + 4, under: shown.label }];
        }
        const words = shown.text ? this.wrap(shown.text, width, body) : [];
        return Array.from({ length: Math.ceil(words.length / most) || 1 }, (_, part) => {
          const lines = words.slice(part * most, (part + 1) * most);
          const last = (part + 1) * most >= words.length;
          return {
            words: lines,
            height: lines.length * body.leading,
            under: last ? shown.label : '',
          };
        });
      });
      return Array.from({ length: Math.max(...cells.map((parts) => parts.length)) }, (_, part) =>
        cells.map((parts) => parts[part] ?? null),
      );
    };
    for (const cells of rows.flatMap(cellsOf)) {
      const height = Math.max(...cells.map((cell) => cell?.height ?? 0)) + label.leading;
      this.room(height);
      const top = this.y;
      for (const [index, cell] of cells.entries()) {
        if (!cell) continue;
        const x = LEFT + index * (width + COLUMN_GAP);
        this.y = top;
        if ('words' in cell) this.lines(cell.words, x, body);
        else {
          const { photo, scale } = cell;
          this.page.drawImage(await this.pdf.embedJpg(photo.body), {
            x,
            y: top - photo.height * scale,
            width: photo.width * scale,
            height: photo.height * scale,
          });
          this.y -= cell.height;
        }
        if (cell.under) this.lines([cell.under], x, label);
      }
      this.y = top - height - 10;
    }
  }

  /** The same for what belongs to nothing beside it: one after another, two to a row. */
  async inTwos(all: readonly Shown[]) {
    const rows = Array.from({ length: Math.ceil(all.length / 2) }, (_, row) => row * 2);
    await this.pairs(rows.map((first) => [all[first], all[first + 1]] as const));
  }

  /** The foot of every page: some words on the left, "2 / 5" on the right. */
  foot(words: string) {
    for (const [index, current] of this.pdf.getPages().entries()) {
      this.page = current;
      const count = `${index + 1} / ${this.pdf.getPageCount()}`;
      const style: Style = { size: 8, leading: 12, ink: MUTED };
      this.draw(words, LEFT, 36, style);
      this.draw(count, RIGHT - this.widthOf(count, style), 36, style);
    }
  }
}
