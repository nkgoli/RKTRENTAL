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
import { longDate } from '@/lib/lease-create/format';
import type { LeaseCharge, LeaseFact } from '@/lib/lease-create/lease-summary';
import { SECTION_TITLES, SECTIONS } from '@/lib/lease-create/templates';
import { agreementDocument, termsIn } from './agreement-document';
import {
  loadFonts,
  otherScripts,
  runsFor,
  shape,
  textWidth,
  wrapText,
  type FontSource,
} from './pdf-text';
import { signingAs } from './signers';

export type SignedAgreementPdfInput = {
  id: string;
  leaseId: string;
  version: number;
  snapshot: unknown;
  snapshotHash: string;
  createdAt: Date;
  signedAt: Date | null;
  parties: {
    id: string;
    role: string;
    userId: string;
    expectedName: string;
    expectedEmail: string;
    fullName: string | null;
    email: string | null;
    phone: string | null;
    consent: boolean | null;
    consentVersion: string | null;
    signedAt: Date | null;
    authenticatedSubjectId: string | null;
    authenticatedEmail: string | null;
    authenticationVersion: bigint | null;
    sessionIssuedAt: number | null;
  }[];
};

type Font = FontSource & { font: PDFFont };
type Face = 'regular' | 'bold' | 'script';
type Style = { size: number; leading: number; face?: Face; ink?: RGB };
type FactsLook = { columns?: number; label?: Style; value?: Style; gap?: number };

const INK = rgb(0.09, 0.14, 0.23);
const MUTED = rgb(0.32, 0.38, 0.48);
const NAVY = rgb(0.07, 0.2, 0.5);
const BLUE = rgb(0.14, 0.36, 0.92);
const RULE = rgb(0.86, 0.89, 0.94);

const STYLES = {
  title: { size: 25, leading: 32, face: 'bold', ink: NAVY },
  heading: { size: 14.5, leading: 20, face: 'bold', ink: NAVY },
  strong: { size: 10.5, leading: 15.5, face: 'bold' },
  body: { size: 10.5, leading: 15.5 },
  /** Several states ask for their notices in 12-point type, some of them in bold. */
  notice: { size: 12, leading: 17.5 },
  label: { size: 8.5, leading: 13, ink: MUTED },
  small: { size: 9, leading: 13.5, ink: MUTED },
  /** The signature record holds many short values. */
  recordTitle: { size: 11.5, leading: 16, face: 'bold', ink: NAVY },
  recordLabel: { size: 8, leading: 11.5, ink: MUTED },
  recordValue: { size: 9.5, leading: 13.5 },
  signature: { size: 24, leading: 30, face: 'script', ink: NAVY },
} satisfies Record<string, Style>;

const PAGE = { width: 612, height: 792 };
const LEFT = 64;
const RIGHT = PAGE.width - LEFT;
const TOP = PAGE.height - 62;
const BOTTOM = 70;
/** Room for the clause numbers. */
const GUTTER = 28;
const COLUMN_GAP = 28;

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

type Party = SignedAgreementPdfInput['parties'][number];
type SignedParty = Party & {
  [K in Exclude<keyof Party, 'consent'>]: NonNullable<Party[K]>;
};

/** Every person who had to sign, in the order the lease lists them, each with a full signature record. */
function signedParties(agreement: SignedAgreementPdfInput): SignedParty[] {
  const snapshot = asRecord(agreement.snapshot);
  const required = Array.isArray(snapshot.parties) ? snapshot.parties.map(asRecord) : [];
  const complete = (party: Party): party is SignedParty =>
    Boolean(
      party.signedAt &&
      party.fullName &&
      party.email &&
      party.phone &&
      party.consent === true &&
      party.consentVersion &&
      party.consentVersion === snapshot.consentVersion &&
      party.authenticatedSubjectId &&
      party.authenticatedEmail,
    ) &&
    party.authenticationVersion !== null &&
    party.sessionIssuedAt !== null;
  const parties = required.flatMap(({ userId }) =>
    agreement.parties.filter((party) => party.userId === userId).filter(complete),
  );
  if (
    !agreement.signedAt ||
    !parties.length ||
    parties.length !== agreement.parties.length ||
    parties.length !== required.length ||
    typeof snapshot.consentText !== 'string' ||
    !snapshot.consentText
  )
    throw new Error(
      'A final agreement PDF requires every frozen party and complete signature evidence.',
    );
  return parties;
}

/** "October 20, 2026, 10:02:00 UTC" */
const stamp = (date: Date) => `${longDate(date)}, ${date.toISOString().slice(11, 19)} UTC`;

/** Final archival path: uses only the immutable snapshot and recorded individual signatures. */
export async function buildSignedAgreementPdf(
  agreement: SignedAgreementPdfInput,
): Promise<Uint8Array> {
  const parties = signedParties(agreement);
  const signedAt = agreement.signedAt!;
  const snapshot = asRecord(agreement.snapshot);
  const { landlord, summary, details, terms, addendums } = agreementDocument(snapshot);
  const home = summary.facts.find((fact) => fact.label === 'Home')?.value;

  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(['Residential lease', home].filter(Boolean).join(', '), {
    showInWindowTitleBar: true,
  });
  pdf.setLanguage('en-US');
  pdf.setAuthor('RocketRental');
  pdf.setCreator('RocketRental signed agreement archive');
  pdf.setCreationDate(signedAt);
  pdf.setModificationDate(signedAt);

  const sources = await loadFonts();
  // Full static fonts preserve composite glyphs and permit exact shaped-glyph positioning.
  const embed = async (source: FontSource): Promise<Font> => ({
    ...source,
    font: await pdf.embedFont(source.bytes, { subset: false }),
  });
  const regular = await embed(sources.regular);
  const bold = await embed(sources.bold);
  const script = await embed(sources.script);
  const others: Font[] = [];
  for (const source of otherScripts(
    JSON.stringify(
      [summary, details, terms, addendums, snapshot.consentText, parties],
      (_, value) => (typeof value === 'bigint' ? String(value) : value),
    ),
    sources,
  ))
    others.push(await embed(source));
  const faces: Record<Face, Font[]> = {
    regular: [regular, ...others],
    bold: [bold, regular, ...others],
    script: [script, regular, ...others],
  };

  let page: PDFPage;
  let y = 0;
  const pageFonts = new WeakMap<PDFPage, Map<PDFFont, PDFName>>();
  const fontName = (font: PDFFont) => {
    const names = pageFonts.get(page) ?? new Map<PDFFont, PDFName>();
    pageFonts.set(page, names);
    const name = names.get(font) ?? page.node.newFontDictionary(font.name, font.ref);
    names.set(font, name);
    return name;
  };
  /** One line of text, with its baseline at `at`. */
  const draw = (
    text: string,
    x: number,
    at: number,
    { size, face = 'regular', ink = INK }: Style,
  ) => {
    // ActualText retains logical Unicode ordering for assistive readers and copied text.
    page.pushOperators(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
        PDFName.of('Span'),
        pdf.context.obj({ ActualText: PDFHexString.fromText(text) }).toString(),
      ]),
    );
    for (const run of runsFor(text, faces[face])) {
      const shaped = shape(run);
      const scale = size / run.font.source.unitsPerEm;
      page.pushOperators(
        beginText(),
        setFontAndSize(fontName(run.font.font), size),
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
  };
  const widthOf = (text: string, style: Style) =>
    textWidth(text, style.size, faces[style.face ?? 'regular']);
  const wrap = (text: string, width: number, style: Style) =>
    wrapText(text, width, style.size, faces[style.face ?? 'regular']);
  /** Breaks a short value into lines of about the same length, so no word is left alone. */
  const balance = (text: string, width: number, style: Style) => {
    let lines = wrap(text, width, style);
    if (lines.length === 1) return lines;
    for (let narrower = width * 0.95; narrower > width / 2; narrower *= 0.95) {
      const next = wrap(text, narrower, style);
      if (next.length > lines.length) break;
      lines = next;
    }
    return lines;
  };
  const rule = (at: number, from = LEFT, to = RIGHT, color = RULE, thickness = 0.75) =>
    page.drawLine({ start: { x: from, y: at }, end: { x: to, y: at }, thickness, color });
  const addPage = () => {
    page = pdf.addPage([PAGE.width, PAGE.height]);
    y = TOP;
  };
  /** Moves to a new page unless this much still fits on the current one. */
  const room = (height: number) => {
    if (y - height < BOTTOM) addPage();
  };
  /** Lines from the top down; `y` ends up under the last one. */
  const lines = (text: string[], x: number, style: Style) => {
    for (const [index, line] of text.entries()) {
      // The last line of a paragraph never starts a page alone.
      room(style.leading * (index === text.length - 2 ? 2 : 1));
      y -= style.leading;
      draw(line, x, y + style.leading * 0.28, style);
    }
  };
  const heading = (text: string, follows: number, style: Style = STYLES.heading, above = 22) => {
    const titles = balance(text, RIGHT - LEFT, style);
    y -= above;
    room(style.leading * titles.length + follows);
    lines(titles, LEFT, style);
    y -= style.leading * 0.3;
  };
  const columnWidth = (columns: number) => (RIGHT - LEFT - COLUMN_GAP * (columns - 1)) / columns;
  /** Labels over their values, two to a row. A long value takes a row of its own. */
  const facts = (
    items: LeaseFact[],
    { columns = 2, label = STYLES.label, value = STYLES.body, gap = 9 }: FactsLook = {},
  ) => {
    const cell = (item: LeaseFact, width: number) => ({
      labels: wrap(item.label, width, label),
      values: balance(item.value, width, value),
    });
    const heightOf = ({ labels, values }: ReturnType<typeof cell>) =>
      labels.length * label.leading + values.length * value.leading;
    const width = columnWidth(columns);
    const rows: LeaseFact[][] = [];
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
        room(Math.min(heightOf(only), label.leading + value.leading * 2));
        lines(only.labels, LEFT, label);
        lines(only.values, LEFT, value);
        y -= gap;
        continue;
      }
      const cells = row.map((item) => cell(item, width));
      const height = Math.max(...cells.map(heightOf));
      room(height);
      const top = y;
      for (const [index, { labels, values }] of cells.entries()) {
        y = top;
        lines(labels, LEFT + index * (width + COLUMN_GAP), label);
        lines(values, LEFT + index * (width + COLUMN_GAP), value);
      }
      y = top - height - gap;
    }
  };
  const chargeTable = (rows: LeaseCharge[]) => {
    for (const [index, row] of rows.entries()) {
      const style = row.total ? STYLES.strong : STYLES.body;
      const names = wrap(row.label, 190, style);
      const when = wrap(row.when, 170, STYLES.body);
      const height = style.leading * Math.max(names.length, when.length) + 9;
      room(height);
      if (index) rule(y);
      const top = y;
      y -= 4;
      lines(names, LEFT, style);
      y = top - 4;
      lines(when, LEFT + 204, { ...STYLES.body, ink: MUTED });
      y = top - 4;
      lines([row.amount], RIGHT - widthOf(row.amount, style), style);
      y = top - height;
    }
  };

  // ---- The lease
  addPage();
  page!.drawRectangle({ x: LEFT, y: y + 4, width: 34, height: 4, color: BLUE });
  y -= 10;
  lines(['Residential lease'], LEFT, STYLES.title);
  y -= 10;
  facts(summary.facts);
  if (summary.charges.length) {
    heading('Rent and charges', 60);
    chargeTable(summary.charges);
  }
  if (details.length) {
    heading('Details', 60);
    facts(details);
  }
  for (const section of SECTIONS) {
    const clauses = termsIn(terms, section);
    if (!clauses.length) continue;
    const base = section === 'DISCLOSURE' ? STYLES.notice : STYLES.body;
    heading(SECTION_TITLES[section], 60);
    for (const [index, term] of clauses.entries()) {
      const title = { ...base, face: 'bold' as const };
      const titles = wrap(term.title, RIGHT - LEFT - GUTTER, title);
      const style: Style = term.bold ? title : base;
      const body = wrap(term.body, RIGHT - LEFT - GUTTER, style);
      if (index) y -= 9;
      room(base.leading * (titles.length + Math.min(body.length, 2)));
      draw(`${index + 1}.`, LEFT, y - base.leading * 0.72, { ...base, ink: MUTED });
      lines(titles, LEFT + GUTTER, title);
      y -= 2;
      lines(body, LEFT + GUTTER, style);
    }
  }
  if (addendums.length) {
    heading('Addendums', 20);
    for (const file of addendums)
      lines(wrap(file.name, RIGHT - LEFT, STYLES.body), LEFT, STYLES.body);
  }

  // ---- Where each person signed
  const half = columnWidth(2);
  const { signature, strong, small } = STYLES;
  const signers = parties.map((party) => {
    const as = signingAs(party.role, party.expectedName, landlord);
    // A name the handwriting has no letters for is signed in plain type.
    const hand = [...party.fullName].every((letter) =>
      script.characters.has(letter.codePointAt(0)!),
    );
    const face: Face = hand ? 'script' : 'regular';
    const wanted = { ...signature, face, size: hand ? signature.size : 17 };
    const size = Math.max(
      13,
      Math.min(wanted.size, (wanted.size * half) / widthOf(party.fullName, wanted)),
    );
    const signed: Style = { ...wanted, size };
    return {
      ...party,
      as,
      signed,
      name: wrap(party.fullName, half, signed),
      printed: wrap(party.expectedName, half, strong),
      under: [...wrap(as, half, small), stamp(party.signedAt)],
    };
  });
  for (let at = 0; at < signers.length; at += 2) {
    const row = signers.slice(at, at + 2);
    const height = Math.max(
      ...row.map(
        ({ name, printed, under }) =>
          signature.leading * name.length +
          8 +
          strong.leading * printed.length +
          small.leading * under.length,
      ),
    );
    if (at) {
      y -= 18;
      room(height);
    } else heading('Signatures', height);
    const top = y;
    for (const [index, { name, signed, printed, under }] of row.entries()) {
      const x = LEFT + index * (half + COLUMN_GAP);
      y = top;
      lines(name, x, signed);
      rule(y - 1, x, x + half, MUTED);
      y -= 8;
      lines(printed, x, strong);
      lines(under, x, small);
    }
    y = top - height;
  }

  // ---- How each signature was made
  const record: FactsLook = { label: STYLES.recordLabel, value: STYLES.recordValue, gap: 7 };
  addPage();
  lines(['Signature record'], LEFT, { ...STYLES.title, size: 19, leading: 25 });
  y -= 6;
  const renews = snapshot.renewsLeaseId;
  facts(
    [
      { label: 'Agreement ID', value: agreement.id },
      { label: 'Version', value: String(agreement.version) },
      { label: 'Sent', value: stamp(agreement.createdAt) },
      { label: 'Completed', value: stamp(signedAt) },
      { label: 'Lease ID', value: agreement.leaseId },
      { label: 'Renews lease', value: typeof renews === 'string' ? renews : '' },
    ],
    record,
  );
  facts([{ label: 'SHA-256 of the agreement', value: agreement.snapshotHash }], {
    ...record,
    columns: 1,
  });
  const block = (title: string, follows: number) => heading(title, follows, STYLES.recordTitle, 13);
  const plain = (text: string, style: Style) => lines(wrap(text, RIGHT - LEFT, style), LEFT, style);
  block('Consent', 40);
  plain(String(snapshot.consentText), STYLES.recordValue);
  y -= 2;
  plain(
    `Accepted by everyone who signed (${String(snapshot.consentVersion)}). Each signature was typed in the signer’s own account. These are not certificate-based digital signatures.`,
    small,
  );
  for (const signer of signers) {
    // Four rows of values: one person is not split over two pages.
    block(signer.fullName, 128);
    facts(
      [
        { label: 'Signed as', value: signer.as },
        { label: 'Signed', value: stamp(signer.signedAt) },
        { label: 'Email', value: signer.email },
        { label: 'Phone', value: signer.phone },
        { label: 'Account email', value: signer.authenticatedEmail },
        { label: 'Signed in', value: stamp(new Date(signer.sessionIssuedAt * 1000)) },
        { label: 'Account ID', value: signer.authenticatedSubjectId },
        { label: 'Signature ID', value: signer.id },
      ],
      record,
    );
  }
  if (addendums.length) {
    block('Addendum files', 60);
    facts(
      addendums.map((file) => ({ label: `${file.name} · ${file.id}`, value: file.sha256 })),
      { ...record, columns: 1 },
    );
    plain('Each file is stored separately and matched by its SHA-256.', small);
  }
  for (const [index, current] of pdf.getPages().entries()) {
    page = current;
    const count = `${index + 1} / ${pdf.getPageCount()}`;
    const foot: Style = { size: 8, leading: 12, ink: MUTED };
    draw(`Version ${agreement.version}  ·  ${agreement.snapshotHash.slice(0, 16)}`, LEFT, 36, foot);
    draw(count, RIGHT - widthOf(count, foot), 36, foot);
  }

  await pdf.attach(
    new TextEncoder().encode(JSON.stringify(agreement.snapshot, null, 2)),
    'agreement-snapshot.json',
    {
      mimeType: 'application/json',
      description:
        'Exact immutable agreement snapshot reviewed and signed by all required parties.',
      creationDate: agreement.createdAt,
      modificationDate: signedAt,
    },
  );
  await pdf.attach(
    new TextEncoder().encode(
      JSON.stringify(
        {
          agreementId: agreement.id,
          leaseId: agreement.leaseId,
          version: agreement.version,
          snapshotHash: agreement.snapshotHash,
          signedAt: agreement.signedAt,
          parties: agreement.parties,
        },
        (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
        2,
      ),
    ),
    'signature-evidence.json',
    {
      mimeType: 'application/json',
      description:
        'Exact individual signature and authentication records; Unicode names remain in logical order.',
      creationDate: signedAt,
      modificationDate: signedAt,
    },
  );
  return pdf.save();
}

function escapePdfText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapLine(line: string, width = 88): string[] {
  const words = line.split(/\s+/);
  const result: string[] = [];
  let current = '';
  for (const word of words) {
    if (current && current.length + word.length + 1 > width) {
      result.push(current);
      current = '';
    }
    if (word.length > width) {
      if (current) result.push(current);
      for (let at = 0; at < word.length; at += width) result.push(word.slice(at, at + width));
      current = '';
    } else current = current ? `${current} ${word}` : word;
  }
  if (current) result.push(current);
  return result.length ? result : [''];
}

/** Paginate every term so long clauses remain in the signed copy. */
export function buildLeasePdf(lines: string[]): Uint8Array {
  const safe = lines.flatMap((line) => wrapLine(line)).map(escapePdfText);
  const pageSize = 38;
  const pages = Array.from({ length: Math.max(1, Math.ceil(safe.length / pageSize)) }, (_, i) =>
    safe.slice(i * pageSize, (i + 1) * pageSize),
  );
  const fontId = 3 + pages.length * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  ];
  const encoder = new TextEncoder();
  pages.forEach((page, pageIndex) => {
    const contentId = 4 + pageIndex * 2;
    const content =
      `BT /F1 16 Tf 56 780 Td (RocketRental lease agreement${pageIndex ? ' - continued' : ''}) Tj ET\n` +
      page.map((line, i) => `BT /F1 10 Tf 56 ${744 - i * 18} Td (${line}) Tj ET`).join('\n') +
      '\n';
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`,
    );
    objects.push(`<< /Length ${encoder.encode(content).length} >>\nstream\n${content}endstream`);
  });
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(encoder.encode(pdf).length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = encoder.encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++)
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return encoder.encode(pdf);
}

export function signedLeaseLines(input: {
  leaseId: string;
  unitLabel: string;
  tenantNames: string[];
  term: string;
  monthlyRent: string;
  deposit: string;
  clauses: string[];
  templateLine?: string;
  signedAt: Date;
}): string[] {
  return [
    `Lease: ${input.leaseId}`,
    `Premises: ${input.unitLabel}`,
    `Tenants: ${input.tenantNames.join(', ')}`,
    `Term: ${input.term}`,
    `Monthly rent: $${input.monthlyRent} - Deposit: $${input.deposit}`,
    ...(input.templateLine ? [input.templateLine] : []),
    ...input.clauses.map((c) => `Clause: ${c}`),
    'Lease summary only. Individual signature evidence is not included in this legacy summary.',
    `Supplied record date: ${input.signedAt.toISOString()}`,
  ];
}
