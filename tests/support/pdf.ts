import { decodePDFRawStream, PDFArray, type PDFDocument, type PDFRawStream } from 'pdf-lib';

export type Line = { page: number; text: string; font: string; size: number; x: number; y: number };

/** What every page draws, as the file spells it. */
export const drawings = (pdf: PDFDocument) =>
  pdf.getPages().map((page) => {
    const content = page.node.Contents();
    // A page can be empty.
    const streams = content instanceof PDFArray ? content.asArray() : content ? [content] : [];
    return streams
      .map((reference) => {
        const stream = pdf.context.lookup(reference) as PDFRawStream;
        return new TextDecoder().decode(decodePDFRawStream(stream).decode());
      })
      .join('\n');
  });
/** The lines on every page, in reading order: their logical text, type size and place. */
export const printedLines = (pdf: PDFDocument): Line[] =>
  drawings(pdf).flatMap((drawing, index) =>
    [...drawing.matchAll(/\/ActualText <FEFF([0-9A-F]*)>([\s\S]*?)EMC/g)].map(
      ([, text, glyphs]) => {
        const [, font, size] = /\/(\S+) ([\d.]+) Tf/.exec(glyphs) ?? [];
        const [, x, y] = /1 0 0 1 (\S+) (\S+) Tm/.exec(glyphs) ?? [];
        return {
          page: index + 1,
          text: String.fromCharCode(
            ...(text.match(/.{4}/g) ?? []).map((unit) => parseInt(unit, 16)),
          ),
          font,
          size: Number(size),
          x: Number(x),
          y: Number(y),
        };
      },
    ),
  );
export const FOOTER = 36;
/** What the pages say between their footers, with every line break read as a space. */
export const printedText = (pdf: PDFDocument) =>
  printedLines(pdf)
    .filter((line) => line.y !== FOOTER)
    .map((line) => line.text)
    .join(' ')
    .replace(/\s+/g, ' ');
