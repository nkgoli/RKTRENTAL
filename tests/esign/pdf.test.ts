import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  decodePDFRawStream,
  type PDFHexString,
} from 'pdf-lib';
import {
  buildSignedAgreementPdf,
  signedLeaseLines,
  type SignedAgreementPdfInput,
} from '@/lib/esign/pdf';
import { assertArchivableText, loadFonts, runsFor, shape } from '@/lib/esign/pdf-text';
import { leaseSnapshot } from '../lease-signing/snapshots';

function snapshotHash(value: unknown): string {
  const canonical = (item: unknown): string => {
    if (Array.isArray(item)) return `[${item.map(canonical).join(',')}]`;
    if (item && typeof item === 'object')
      return `{${Object.entries(item)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, field]) => `${JSON.stringify(key)}:${canonical(field)}`)
        .join(',')}}`;
    return JSON.stringify(item);
  };
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function example(): SignedAgreementPdfInput {
  const people = [
    { fullName: 'Zoë García', role: 'OWNER', email: 'owner@example.test' },
    { fullName: '李明', role: 'TENANT', email: 'tenant@example.test' },
    { fullName: 'Олена Коваль', role: 'TENANT', email: 'cotenant@example.test' },
  ];
  const parties = people.map((person, index) => ({
    ...person,
    id: `party-${index}`,
    userId: `user-${index}`,
    expectedName: person.fullName,
    expectedEmail: person.email,
    phone: `+1 415 555 010${index}`,
    consent: true,
    consentVersion: 'lease-esign-v1',
    signedAt: new Date(`2026-10-20T10:0${index}:00.000Z`),
    authenticatedSubjectId: `user-${index}`,
    authenticatedEmail: person.email,
    authenticationVersion: 1792400000000n,
    sessionIssuedAt: 1792400000,
  }));
  const agreement: SignedAgreementPdfInput = {
    id: 'synthetic-agreement-3',
    leaseId: 'synthetic-renewal-lease',
    version: 3,
    createdAt: new Date('2026-10-19T09:00:00.000Z'),
    signedAt: parties[2].signedAt,
    snapshotHash: 'a'.repeat(64),
    parties,
    snapshot: {
      schemaVersion: 1,
      leaseId: 'synthetic-renewal-lease',
      renewsLeaseId: 'synthetic-prior-lease',
      property: {
        name: 'Cedar Court',
        street: '101 Example Lane',
        city: 'San Francisco',
        state: 'CA',
        postalCode: '94102',
      },
      unit: { id: 'synthetic-unit', number: '4B' },
      lessor: { name: 'Zoë García', email: 'owner@example.test' },
      startDate: '2026-11-01T00:00:00.000Z',
      endDate: '2027-10-31T00:00:00.000Z',
      monthlyRent: '2450.00',
      deposit: '2450.00',
      lateFee: '75.00',
      graceDays: 5,
      rentDueDay: 1,
      prorateFirstMonth: false,
      moveInFee: '125.00',
      petDeposit: '300.00',
      occupants: 'Three residents',
      templateId: 'standard-residential',
      templateVersion: 2,
      termsSnapshot: {
        items: [
          {
            id: 'custom-residential',
            section: 'CLAUSE',
            title: 'Custom agreement',
            body: 'All agreed terms remain readable. '.repeat(320) + 'FINAL AGREED SENTENCE.',
          },
        ],
        template: {
          items: [
            {
              title: 'Unused option',
              body: 'UNSELECTED TEMPLATE OPTION',
              includeWhen: 'PETS_ALLOWED',
            },
          ],
        },
      },
      wizard: {
        customRules: 'Quiet hours after 10 pm.\nKeep common areas accessible.',
        keyFee: '20.00',
        returnedPaymentFee: '35.00',
      },
      selectedText: {
        clauses: [
          {
            id: 'residential-use',
            label: 'Residential use only',
            description: 'The unit may be used only as a private residence.',
          },
        ],
      },
      parties: parties.map((party) => ({
        userId: party.userId,
        role: party.role,
        expectedName: party.expectedName,
        expectedEmail: party.expectedEmail,
      })),
      consentVersion: 'lease-esign-v1',
      consentText:
        'I have reviewed this agreement and consent to sign it electronically. My typed full name is my signature on this agreement version.',
      addendums: [
        {
          documentId: 'original-pet-addendum',
          name: 'Pet agreement - approved cat.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 2048,
          sha256: 'b'.repeat(64),
        },
      ],
    },
  };
  agreement.snapshotHash = snapshotHash(agreement.snapshot);
  return agreement;
}

function evidence(name: string, bytes: Uint8Array) {
  if (process.env.WRITE_PDF_EVIDENCE === '1') {
    mkdirSync('docs/leases/pdf-evidence', { recursive: true });
    writeFileSync(`docs/leases/pdf-evidence/${name}.pdf`, bytes);
  }
}

type Line = { page: number; text: string; font: string; size: number; x: number; y: number };

/** What every page draws, as the file spells it. */
const drawings = (pdf: PDFDocument) =>
  pdf.getPages().map((page) => {
    const content = page.node.Contents();
    const streams = content instanceof PDFArray ? content.asArray() : [content!];
    return streams
      .map((reference) => {
        const stream = pdf.context.lookup(reference) as PDFRawStream;
        return new TextDecoder().decode(decodePDFRawStream(stream).decode());
      })
      .join('\n');
  });
/** The lines on every page, in reading order: their logical text, type size and place. */
const printedLines = (pdf: PDFDocument): Line[] =>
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
const FOOTER = 36;
/** What the pages say between their footers, with every line break read as a space. */
const printedText = (pdf: PDFDocument) =>
  printedLines(pdf)
    .filter((line) => line.y !== FOOTER)
    .map((line) => line.text)
    .join(' ')
    .replace(/\s+/g, ' ');

function attachment(pdf: PDFDocument, name: string) {
  const names = pdf.catalog
    .lookup(PDFName.of('Names'), PDFDict)
    .lookup(PDFName.of('EmbeddedFiles'), PDFDict)
    .lookup(PDFName.of('Names'), PDFArray);
  for (let index = 0; index < names.size(); index += 2) {
    if ((names.lookup(index) as PDFHexString).decodeText() !== name) continue;
    const file = names
      .lookup(index + 1, PDFDict)
      .lookup(PDFName.of('EF'), PDFDict)
      .lookup(PDFName.of('F')) as PDFRawStream;
    return JSON.parse(new TextDecoder().decode(decodePDFRawStream(file).decode()));
  }
  throw new Error(`No attachment named ${name}`);
}

/** The same signatures on a lease as it is written now. */
function currentLease(change: (snapshot: typeof leaseSnapshot) => void = () => {}) {
  const agreement = example();
  const snapshot = structuredClone(leaseSnapshot);
  change(snapshot);
  const [owner, tenant] = agreement.parties;
  agreement.parties = [
    { ...owner, fullName: 'Owner Account', expectedName: 'Owner Account' },
    { ...tenant, fullName: 'Tenant One', expectedName: 'Tenant One' },
  ];
  const { consentText, consentVersion } = agreement.snapshot as Record<string, string>;
  agreement.snapshot = {
    ...snapshot,
    consentText,
    consentVersion,
    parties: agreement.parties.map(({ userId, role, expectedName, expectedEmail }) => ({
      userId,
      role,
      expectedName,
      expectedEmail,
    })),
  };
  agreement.snapshotHash = snapshotHash(agreement.snapshot);
  return agreement;
}

describe('immutable signed agreement PDF', () => {
  it('has the colors of the lease on screen', async () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../src/styles/globals.css'), 'utf8');
    const screen = ['design-text', 'design-muted', 'rr-border'].map(
      (name) => new RegExp(`--${name}: #([\\da-f]{6});`).exec(css)![1],
    );
    const hex = (part: string) =>
      Math.round(Number(part) * 255)
        .toString(16)
        .padStart(2, '0');
    const pdf = await PDFDocument.load(await buildSignedAgreementPdf(currentLease()));
    const used = drawings(pdf).flatMap((drawing) =>
      [...drawing.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) (?:rg|RG)\b/g)].map(([, ...parts]) =>
        parts.map(hex).join(''),
      ),
    );
    expect([...new Set(used)].sort()).toEqual(screen.sort());
  });

  it('prints every agreed term, then who signed and how', async () => {
    const agreement = example();
    const bytes = await buildSignedAgreementPdf(agreement);
    evidence('synthetic-long-signed-agreement', bytes);
    const pdf = await PDFDocument.load(bytes);
    const text = printedText(pdf);
    expect(pdf.getTitle()).toBe(
      'Residential lease, Cedar Court, 101 Example Lane, Unit 4B, San Francisco, CA 94102',
    );
    for (const phrase of [
      'November 1, 2026 to October 31, 2027',
      '$2,450.00',
      '$75.00',
      '$125.00',
      '$300.00',
      '$20.00',
      '$35.00',
      'FINAL AGREED SENTENCE.',
      'Residential use only',
      'Quiet hours after 10 pm. Keep common areas accessible.',
      'Pet agreement - approved cat.pdf',
      'Zoë García',
      '李明',
      'Олена Коваль',
      'owner@example.test',
      'tenant@example.test',
      'cotenant@example.test',
      '+1 415 555 0102',
      'October 20, 2026, 10:02:00 UTC',
      'I have reviewed this agreement and consent to sign it electronically.',
      'lease-esign-v1',
      'user-2',
      'party-2',
      agreement.id,
      agreement.leaseId,
      agreement.snapshotHash,
      'synthetic-prior-lease',
      'original-pet-addendum',
      'b'.repeat(64),
    ])
      expect(text).toContain(phrase);
    const order = [
      'Residential lease',
      'Rent and charges',
      'Terms',
      'House rules',
      'Addendums',
      'Signatures',
      'Signature record',
    ];
    const lines = printedLines(pdf);
    const places = order.map((title) => lines.findIndex((line) => line.text === title));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(text).not.toContain('mock');
    // What nobody agreed to is not printed; the exact record it came from travels with the file.
    expect(text).not.toContain('UNSELECTED TEMPLATE OPTION');
    expect(attachment(pdf, 'agreement-snapshot.json')).toEqual(agreement.snapshot);
    expect(attachment(pdf, 'signature-evidence.json')).toMatchObject({
      agreementId: agreement.id,
      snapshotHash: agreement.snapshotHash,
      parties: agreement.parties.map((party) => ({
        fullName: party.fullName,
        signedAt: party.signedAt!.toISOString(),
        authenticationVersion: '1792400000000',
        sessionIssuedAt: 1792400000,
      })),
    });
    for (const page of pdf.getPages()) expect(page.getSize()).toEqual({ width: 612, height: 792 });
    for (const line of lines) {
      expect(line.x).toBeGreaterThanOrEqual(64);
      expect(line.x).toBeLessThan(548);
      expect(line.y === FOOTER || line.y > 70).toBe(true);
      expect(line.y).toBeLessThan(740);
    }
  }, 30000);

  it('prints a lease the way it was signed on screen', async () => {
    const pdf = await PDFDocument.load(await buildSignedAgreementPdf(currentLease()));
    const lines = printedLines(pdf);
    const line = (text: string) => lines.find((item) => item.text === text)!;
    expect(lines.map((item) => item.text)).toEqual(
      expect.arrayContaining([
        'Synthetic Homes',
        'March 1, 2035',
        '$1,690.00',
        'Terms',
        '1.',
        'Use',
        'Only as a home.',
        'House rules',
        'From 10 pm to 7 am.',
        'Disclosures',
        'None known.',
        // Somebody signs for a company the lease names as landlord.
        'Landlord, for Synthetic Homes',
      ]),
    );
    expect(lines.map((item) => item.text).join(' ')).not.toContain('nobody sees');
    // States ask for some notices in 12-point type, and for some of those in bold.
    expect(line('Only as a home.')).toMatchObject({ size: 10.5 });
    expect(line('Only as a home.').font).toContain('NotoSans-Regular');
    expect(line('None known.')).toMatchObject({ size: 12 });
    expect(line('None known.').font).toContain('NotoSans-Bold');
    // The typed name stands on the line in handwriting, with the printed name under it.
    const signed = lines.filter(
      (item) => item.text === 'Tenant One' && item.page === line('Signatures').page,
    );
    expect(signed.slice(-2).map((item) => item.font.replace(/-\d+$/, ''))).toEqual([
      'DancingScript-Medium',
      'NotoSans-Bold',
    ]);
  }, 30000);

  it('starts the lease with its rent and charges', async () => {
    const pdf = await PDFDocument.load(await buildSignedAgreementPdf(currentLease()));
    const lines = printedLines(pdf);
    const at = (text: string) => lines.findIndex((line) => line.text === text);
    expect(lines[at('Rent and charges')].page).toBe(1);
    expect(at('Rent and charges')).toBeLessThan(at('Terms'));
  }, 30000);

  it('keeps long names and long values whole', async () => {
    const name = Array.from({ length: 24 }, (_, index) => `Maximiliana${index}`).join(' ');
    const occupants = Array.from({ length: 300 }, (_, index) => `Resident${index}`).join(', ');
    const agreement = currentLease((snapshot) => {
      snapshot.wizard.occupants = occupants;
    });
    agreement.parties[1].fullName = name;
    const bytes = await buildSignedAgreementPdf(agreement);
    const pdf = await PDFDocument.load(bytes);
    const text = printedText(pdf);
    expect(text).toContain(name);
    expect(text).toContain(occupants);
    // Smaller, but never too small to read.
    const signature = printedLines(pdf).find((line) => line.text.startsWith('Maximiliana0'))!;
    expect(signature.size).toBeGreaterThanOrEqual(13);
    evidence('synthetic-long-names', bytes);
  }, 30000);

  it('prints every letter on its own, so any reader can search for "fixed" or "effect"', async () => {
    const { regular, bold, script } = await loadFonts();
    for (const face of [regular, bold, script])
      for (const word of ['fixed', 'effect', 'conflict', 'office'])
        expect(shape(runsFor(word, [face])[0]).glyphs).toHaveLength(word.length);
  });

  it('produces identical bytes on retry', async () => {
    const agreement = example();
    const snapshot = agreement.snapshot as Record<string, unknown>;
    snapshot.termsSnapshot = {
      items: [
        { title: 'Renewal terms', body: 'The renewal retains the agreed residential terms.' },
      ],
    };
    agreement.snapshotHash = snapshotHash(agreement.snapshot);
    const first = await buildSignedAgreementPdf(agreement);
    const retry = await buildSignedAgreementPdf(agreement);
    expect(createHash('sha256').update(first).digest('hex')).toBe(
      createHash('sha256').update(retry).digest('hex'),
    );
    evidence('synthetic-renewal-with-addendum-reference', first);
  }, 30000);

  it('refuses partial signatures or a missing member of the frozen signer roster', async () => {
    const partial = example();
    partial.parties[1].signedAt = null;
    await expect(buildSignedAgreementPdf(partial)).rejects.toThrow('complete signature evidence');
    const missing = example();
    missing.parties.pop();
    await expect(buildSignedAgreementPdf(missing)).rejects.toThrow('complete signature evidence');
  });

  it('preflights and renders Arabic, Hebrew and Devanagari actual signer names', async () => {
    const names = ['محمد أحمد', 'אביגיל', 'अर्जुन'];
    for (const name of names) await expect(assertArchivableText(name)).resolves.toBeUndefined();
    await expect(assertArchivableText('unsupported \u{1F680}')).rejects.toThrow('U+1F680');
    const agreement = example();
    const snapshot = agreement.snapshot as Record<string, unknown>;
    snapshot.termsSnapshot = {
      items: [
        {
          title: 'Agreed terms',
          body: 'The terms were reviewed and signed by each designated party.',
        },
      ],
    };
    agreement.parties.forEach((party, index) => {
      party.fullName = names[index];
      party.expectedName = names[index];
    });
    snapshot.parties = agreement.parties.map((party) => ({
      userId: party.userId,
      role: party.role,
      expectedName: party.expectedName,
      expectedEmail: party.expectedEmail,
    }));
    agreement.snapshotHash = snapshotHash(snapshot);
    const bytes = await buildSignedAgreementPdf(agreement);
    const text = printedText(await PDFDocument.load(bytes));
    for (const name of names) expect(text).toContain(name);
    evidence('synthetic-multiscript-signatures', bytes);
  }, 30000);

  it('refuses missing consent and authentication audit fields', async () => {
    for (const field of [
      'consent',
      'consentVersion',
      'authenticatedSubjectId',
      'authenticationVersion',
    ] as const) {
      const agreement = example();
      agreement.parties[0][field] = null;
      await expect(buildSignedAgreementPdf(agreement)).rejects.toThrow(
        'complete signature evidence',
      );
    }
  });

  it('fails explicitly for unavailable glyphs instead of archiving corrupted names', async () => {
    const agreement = example();
    agreement.parties[0].fullName = 'Name \u{1F680}';
    await expect(buildSignedAgreementPdf(agreement)).rejects.toThrow('U+1F680');
  }, 30000);

  it('does not fabricate evidence in legacy summary lines', () => {
    const lines = signedLeaseLines({
      leaseId: 'legacy',
      unitLabel: '4B',
      tenantNames: ['Alex'],
      term: '2026',
      monthlyRent: '1000',
      deposit: '1000',
      clauses: [],
      signedAt: new Date('2026-10-20'),
    }).join('\n');
    expect(lines).toContain('signature evidence is not included');
    expect(lines).not.toContain('mock');
    expect(lines).not.toContain('Signer: Alex - signed');
  });
});
