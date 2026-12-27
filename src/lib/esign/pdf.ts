import { SECTION_TITLES, SECTIONS } from '@/lib/lease-create/templates';
import {
  columnWidth,
  COLUMN_GAP,
  LEFT,
  MUTED,
  Paper,
  RIGHT,
  stamp,
  STYLES,
  type FactsLook,
  type Style,
} from '@/lib/pdf/paper';
import { agreementDocument, termsIn, type AgreementDocument } from './agreement-document';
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

/** Room for the clause numbers. */
const GUTTER = 28;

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

const titleOf = ({ summary }: AgreementDocument) =>
  ['Residential lease', summary.facts.find((fact) => fact.label === 'Home')?.value]
    .filter(Boolean)
    .join(', ');

/** The lease from its title to its addendums, the way it reads on screen. */
function drawLease(paper: Paper, { summary, details, terms, addendums }: AgreementDocument) {
  paper.addPage();
  paper.lines(['Residential lease'], LEFT, STYLES.title);
  paper.y -= 12;
  paper.rule(paper.y);
  paper.y -= 14;
  paper.facts(summary.facts);
  paper.rule(paper.y);
  if (summary.charges.length) {
    paper.heading('Rent and charges', 60);
    paper.amounts(summary.charges);
  }
  if (details.length) {
    paper.heading('Details', 60);
    paper.facts(details);
  }
  for (const section of SECTIONS) {
    const clauses = termsIn(terms, section);
    if (!clauses.length) continue;
    const base = section === 'DISCLOSURE' ? STYLES.notice : STYLES.body;
    paper.heading(SECTION_TITLES[section], 60);
    for (const [index, term] of clauses.entries()) {
      const title = { ...base, face: 'bold' as const };
      const titles = paper.wrap(term.title, RIGHT - LEFT - GUTTER, title);
      const style: Style = term.bold ? title : base;
      const body = paper.wrap(term.body, RIGHT - LEFT - GUTTER, style);
      if (index) paper.y -= 9;
      paper.room(base.leading * (titles.length + Math.min(body.length, 2)));
      paper.draw(`${index + 1}.`, LEFT, paper.y - base.leading * 0.72, { ...base, ink: MUTED });
      paper.lines(titles, LEFT + GUTTER, title);
      paper.y -= 2;
      paper.lines(body, LEFT + GUTTER, style);
    }
  }
  if (addendums.length) {
    paper.heading('Addendums', 20);
    for (const file of addendums) paper.text(file.name);
  }
}

/** Room to write by hand above the line, and the share of it that is for the day. */
const HAND = 34;
const DAY = 0.28;

/**
 * A lease to print: whoever signs has a line for the signature and one for the day. Without a name it
 * only says as what they sign.
 */
export async function buildLeaseToSign(
  document: AgreementDocument,
  signers: { name: string; role: string }[],
  now: Date,
): Promise<Uint8Array> {
  const paper = await Paper.open(
    { title: titleOf(document), creator: 'RocketRental', on: now },
    JSON.stringify([document, signers]),
  );
  drawLease(paper, document);
  const half = columnWidth(2);
  const { strong, small } = STYLES;
  const people = signers.map(({ name, role }) => ({
    printed: name ? paper.wrap(name, half, strong) : [],
    under: paper.wrap(role, half, small),
  }));
  for (let at = 0; at < people.length; at += 2) {
    const row = people.slice(at, at + 2);
    const height = Math.max(
      ...row.map(
        ({ printed, under }) =>
          HAND + 8 + strong.leading * printed.length + small.leading * under.length,
      ),
    );
    if (at) {
      paper.y -= 18;
      paper.room(height);
    } else paper.heading('Signatures', height);
    const top = paper.y;
    for (const [index, { printed, under }] of row.entries()) {
      const x = LEFT + index * (half + COLUMN_GAP);
      const day = x + half * (1 - DAY);
      paper.y = top - HAND;
      paper.rule(paper.y, x, day - 10, MUTED);
      paper.rule(paper.y, day, x + half, MUTED);
      paper.y -= 8;
      paper.draw('Date', day, paper.y - small.leading * 0.72, small);
      paper.lines(printed, x, strong);
      paper.lines(under, x, small);
    }
    paper.y = top - height;
  }
  paper.foot(titleOf(document));
  return paper.pdf.save();
}

/** Final archival path: uses only the immutable snapshot and recorded individual signatures. */
export async function buildSignedAgreementPdf(
  agreement: SignedAgreementPdfInput,
): Promise<Uint8Array> {
  const parties = signedParties(agreement);
  const signedAt = agreement.signedAt!;
  const snapshot = asRecord(agreement.snapshot);
  const document = agreementDocument(snapshot);
  const { landlord, summary, details, terms, addendums } = document;

  const paper = await Paper.open(
    {
      title: titleOf(document),
      creator: 'RocketRental signed agreement archive',
      on: signedAt,
    },
    JSON.stringify(
      [summary, details, terms, addendums, snapshot.consentText, parties],
      (_, value) => (typeof value === 'bigint' ? String(value) : value),
    ),
    { handwriting: true },
  );

  drawLease(paper, document);

  // ---- Where each person signed
  const half = columnWidth(2);
  const { signature, strong, small } = STYLES;
  const signers = parties.map((party) => {
    const as = signingAs(party.role, party.expectedName, landlord);
    // A name the handwriting has no letters for is signed in plain type.
    const hand = paper.hasHand(party.fullName);
    const wanted: Style = hand ? signature : { ...signature, face: 'regular', size: 17 };
    const size = Math.max(
      13,
      Math.min(wanted.size, (wanted.size * half) / paper.widthOf(party.fullName, wanted)),
    );
    const signed: Style = { ...wanted, size };
    return {
      ...party,
      as,
      signed,
      name: paper.wrap(party.fullName, half, signed),
      printed: paper.wrap(party.expectedName, half, strong),
      under: [...paper.wrap(as, half, small), stamp(party.signedAt)],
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
      paper.y -= 18;
      paper.room(height);
    } else paper.heading('Signatures', height);
    const top = paper.y;
    for (const [index, { name, signed, printed, under }] of row.entries()) {
      const x = LEFT + index * (half + COLUMN_GAP);
      paper.y = top;
      paper.lines(name, x, signed);
      paper.rule(paper.y - 1, x, x + half, MUTED);
      paper.y -= 8;
      paper.lines(printed, x, strong);
      paper.lines(under, x, small);
    }
    paper.y = top - height;
  }

  // ---- How each signature was made
  const record: FactsLook = { label: STYLES.recordLabel, value: STYLES.recordValue, gap: 7 };
  paper.addPage();
  paper.lines(['Signature record'], LEFT, { ...STYLES.title, size: 19, leading: 25 });
  paper.y -= 6;
  const renews = snapshot.renewsLeaseId;
  paper.facts(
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
  paper.facts([{ label: 'SHA-256 of the agreement', value: agreement.snapshotHash }], {
    ...record,
    columns: 1,
  });
  const block = (title: string, follows: number) =>
    paper.heading(title, follows, STYLES.recordTitle, 13);
  block('Consent', 40);
  paper.text(String(snapshot.consentText), STYLES.recordValue);
  paper.y -= 2;
  paper.text(
    `Accepted by everyone who signed (${String(snapshot.consentVersion)}). Each signature was typed in the signer’s own account. These are not certificate-based digital signatures.`,
    small,
  );
  for (const signer of signers) {
    // Four rows of values: one person is not split over two pages.
    block(signer.fullName, 128);
    paper.facts(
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
    paper.facts(
      addendums.map((file) => ({ label: `${file.name} · ${file.id}`, value: file.sha256 })),
      { ...record, columns: 1 },
    );
    paper.text('Each file is stored separately and matched by its SHA-256.', small);
  }
  paper.foot(`Version ${agreement.version}  ·  ${agreement.snapshotHash.slice(0, 16)}`);

  await paper.pdf.attach(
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
  await paper.pdf.attach(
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
  return paper.pdf.save();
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
