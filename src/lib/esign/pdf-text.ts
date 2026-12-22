import { readFile } from 'node:fs/promises';
import path from 'node:path';
import 'regenerator-runtime/runtime';
import fontkit, { type Font as SourceFont, type GlyphRun } from '@pdf-lib/fontkit';
import bidiFactory from 'bidi-js';

/** Fonts and measured text for the signed PDF. */

export type FontSource = { bytes: Uint8Array; source: SourceFont; characters: Set<number> };
export type Run<F extends FontSource> = {
  text: string;
  font: F;
  level: number;
  start: number;
  end: number;
};

const FILES = {
  regular: 'NotoSans-Regular.ttf',
  bold: 'NotoSans-Bold.ttf',
  /** What a typed name is signed in. */
  script: 'DancingScript-Medium.ttf',
};
/** One font for each further script, tried in this order. */
const OTHER_SCRIPTS = [
  'NotoSansSC-Regular.ttf',
  'NotoSansArabic-Regular.ttf',
  'NotoSansHebrew-Regular.ttf',
  'NotoSansDevanagari-Regular.ttf',
];

export type PdfFonts = Record<keyof typeof FILES, FontSource> & { others: FontSource[] };

const bidi = bidiFactory();
let fonts: Promise<PdfFonts> | undefined;

async function read(filename: string): Promise<FontSource> {
  const bytes = await readFile(path.join(process.cwd(), 'public', 'fonts', filename));
  const source = fontkit.create(bytes);
  return { bytes, source, characters: new Set(source.characterSet) };
}

export function loadFonts(): Promise<PdfFonts> {
  fonts ??= Promise.all([
    read(FILES.regular),
    read(FILES.bold),
    read(FILES.script),
    ...OTHER_SCRIPTS.map(read),
  ])
    .then(([regular, bold, script, ...others]) => ({ regular, bold, script, others }))
    .catch((error: unknown) => {
      fonts = undefined;
      throw error;
    });
  return fonts;
}

// Missing characters must leave archival recoverable, never silently replace a legal name.
const unsupported = (point: number) =>
  new Error(
    `PDF font does not support U+${point.toString(16).toUpperCase()}; install an appropriate archival font.`,
  );

/** The fonts of other scripts this text needs beside the regular one. */
export function otherScripts(value: string, { regular, others }: PdfFonts): Set<FontSource> {
  const needed = new Set<FontSource>();
  for (const character of safeText(value)) {
    const point = character.codePointAt(0)!;
    if (character === '\n' || regular.characters.has(point)) continue;
    const font = others.find((candidate) => candidate.characters.has(point));
    if (!font) throw unsupported(point);
    needed.add(font);
  }
  return needed;
}

/** Validate before committing a signature; adding a font also makes old failed archives retryable. */
export async function assertArchivableText(value: string): Promise<void> {
  otherScripts(value, await loadFonts());
}

export function safeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ')
    .replace(
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,
      (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
}

/** The line in the order it is drawn, split where the font or the direction changes. */
export function runsFor<F extends FontSource>(text: string, available: F[]): Run<F>[] {
  const runs: Run<F>[] = [];
  const embedding = bidi.getEmbeddingLevels(text, 'ltr');
  const mirrored = bidi.getMirroredCharactersMap(text, embedding);
  let offset = 0;
  for (const character of text) {
    const rendered = mirrored.get(offset) ?? character;
    const point = rendered.codePointAt(0)!;
    const previous = runs.at(-1);
    const level = embedding.levels[offset];
    // Keep common spaces and punctuation with their script when the bidi level agrees.
    const font =
      previous?.level === level &&
      /^[\p{P}\p{Z}]$/u.test(rendered) &&
      previous.font.characters.has(point)
        ? previous.font
        : available.find((candidate) => candidate.characters.has(point));
    if (!font) throw unsupported(point);
    if (previous?.font === font && previous.level === level) {
      previous.text += rendered;
      previous.end = offset + character.length - 1;
    } else
      runs.push({ text: rendered, font, level, start: offset, end: offset + character.length - 1 });
    offset += character.length;
  }
  const visual = bidi.getReorderedIndices(text, embedding);
  const positions = new Map(visual.map((logical, index) => [logical, index]));
  return runs.sort(
    (a, b) =>
      Math.min(positions.get(a.start)!, positions.get(a.end)!) -
      Math.min(positions.get(b.start)!, positions.get(b.end)!),
  );
}

export function shape(run: Run<FontSource>): GlyphRun {
  // Fontkit supports direction in its runtime API; the bundled declarations omit these arguments.
  const layout = run.font.source.layout as (
    text: string,
    features: Record<string, boolean> | undefined,
    script: undefined,
    language: undefined,
    direction: 'ltr' | 'rtl',
  ) => GlyphRun;
  const rightToLeft = run.level % 2 === 1;
  return layout.call(
    run.font.source,
    run.text,
    // Joined "fi" and "ff" letters keep some readers from finding "fixed" or "effect".
    rightToLeft ? undefined : { liga: false },
    undefined,
    undefined,
    rightToLeft ? 'rtl' : 'ltr',
  );
}

export const textWidth = (text: string, size: number, available: FontSource[]) =>
  runsFor(text, available).reduce(
    (total, run) => total + (shape(run).advanceWidth * size) / run.font.source.unitsPerEm,
    0,
  );

const measured = new WeakMap<FontSource[], Map<string, number>>();

/** A word's width at size 1. A lease repeats its words, and shaping them is the slow part. */
function wordWidth(word: string, available: FontSource[]): number {
  let widths = measured.get(available);
  if (!widths) measured.set(available, (widths = new Map()));
  let width = widths.get(word);
  if (width === undefined) widths.set(word, (width = textWidth(word, 1, available)));
  return width;
}

/** Wrap by measured glyph widths, splitting long identifiers without dropping any characters. */
export function wrapText(
  text: string,
  width: number,
  size: number,
  available: FontSource[],
): string[] {
  return safeText(text)
    .split('\n')
    .flatMap((paragraph) => {
      const lines: string[] = [];
      let line = '';
      let used = 0;
      const push = () => {
        lines.push(line);
        line = '';
        used = 0;
      };
      for (const token of paragraph.match(/\S+|\s+/gu) ?? []) {
        const needed = wordWidth(token, available) * size;
        if (used + needed > width) {
          if (line) push();
          // The space a line breaks at is not carried to the next one.
          if (/^\s+$/u.test(token)) continue;
          if (needed > width) {
            for (const character of token) {
              if (line && textWidth(line + character, size, available) > width) push();
              line += character;
            }
            used = textWidth(line, size, available);
            continue;
          }
        }
        line += token;
        used += needed;
      }
      if (line || !lines.length) push();
      return lines;
    });
}
