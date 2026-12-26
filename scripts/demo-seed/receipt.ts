import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { formatMoney } from '../../src/lib/ledger/statement';
import { formatDate } from '../../src/lib/properties/format';

const INK = rgb(0.09, 0.1, 0.12);
const LINE = rgb(0.8, 0.81, 0.83);

/** A receipt as somebody who repairs things would write it. */
export async function receiptPdf({
  from,
  home,
  what,
  cents,
  on,
}: {
  from: string;
  home: string;
  what: string;
  cents: number;
  on: Date;
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Receipt from ${from}`);
  pdf.setCreationDate(on);
  pdf.setModificationDate(on);
  const page = pdf.addPage([612, 792]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [left, right] = [64, 548];
  const row = (y: number, start: string, end: string, { size = 11, font = regular } = {}) => {
    page.drawText(start, { x: left, y, size, font, color: INK });
    const x = right - font.widthOfTextAtSize(end, size);
    page.drawText(end, { x, y, size, font, color: INK });
  };
  const rule = (y: number) =>
    page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.75, color: LINE });
  row(712, from, 'Receipt', { size: 18, font: bold });
  row(686, home, formatDate(on));
  rule(664);
  row(640, what, formatMoney(cents));
  rule(624);
  row(600, 'Paid', formatMoney(cents), { font: bold });
  return pdf.save();
}
