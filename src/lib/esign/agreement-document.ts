import { coerceDraft } from '@/lib/lease-create/draft-model';
import { fieldLabel, splitWording } from '@/lib/lease-create/fields';
import { amountText, dateText, listText, ordinal } from '@/lib/lease-create/format';
import {
  extraRows,
  leaseSummary,
  type LeaseCharge,
  type LeaseFact,
  type LeaseSummary,
} from '@/lib/lease-create/lease-summary';
import { SECTIONS, type TemplateItem, type TemplateSection } from '@/lib/lease-create/templates';
import { readExtras } from '@/lib/ledger/core';
import { onPaper } from '@/lib/ledger/extras';
import { unitName } from '@/lib/properties/format';

/**
 * A sent lease as a document, read only from the copy frozen when it was sent. The signing page,
 * the lease page and the signed PDF all print this, so they say the same thing in the same order.
 */

export type AgreementTerm = Pick<TemplateItem, 'id' | 'section' | 'title' | 'body' | 'bold'>;
export type AgreementAddendum = { id: string; name: string; mimeType: string; sha256: string };
export type AgreementDocument = {
  /** The landlord the lease names, who may not be the person signing for them. */
  landlord: string;
  summary: LeaseSummary;
  /** What older leases also recorded beside their wording. */
  details: LeaseFact[];
  terms: AgreementTerm[];
  addendums: AgreementAddendum[];
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const list = (value: unknown) => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
const yesNo = (value: unknown) => (typeof value === 'boolean' ? (value ? 'Yes' : 'No') : '');
const amount = (value: unknown) => (Number(text(value)) > 0 ? amountText(text(value)) : '');

/** A lease sent before blanks were checked can still hold some; each is printed by its name. */
const readable = (body: string) =>
  splitWording(body)
    .map((part) => ('text' in part ? part.text : `[${fieldLabel(part.key)}]`))
    .join('');

function earlierSummary(s: Record<string, unknown>): LeaseSummary {
  const property = record(s.property);
  const wizard = record(s.wizard);
  const lessor = record(s.lessor);
  const number = text(record(s.unit).number);
  const start = dateText(text(s.startDate).slice(0, 10));
  const end = dateText(text(s.endDate).slice(0, 10));
  const grace = Number(s.graceDays) || 0;
  const rentDueDay = Number(s.rentDueDay) || 1;
  const [startDate, endDate] = [s.startDate, s.endDate].map((day) => new Date(text(day)));
  const extras = readExtras(s.rentExtras);
  const lease = onPaper({
    ...{ startDate, endDate, term: 'FIXED', monthlyRentCents: 0, rentDueDay, extras },
  });
  const row = (label: string, when: string, value: unknown): LeaseCharge[] =>
    amount(value) ? [{ label, when, amount: amount(value) }] : [];
  return {
    facts: [
      { label: 'Landlord', value: text(lessor.name) || text(lessor.signingName) },
      {
        label: 'Tenant',
        value: listText(
          list(s.parties)
            .filter((party) => party.role === 'TENANT')
            .map((party) => text(party.expectedName)),
        ),
      },
      {
        label: 'Home',
        value: [
          text(property.name),
          text(property.street),
          number && unitName(number),
          text(property.city),
          `${text(property.state)} ${text(property.postalCode)}`.trim(),
        ]
          .filter(Boolean)
          .join(', '),
      },
      { label: 'Term', value: start && end ? `${start} to ${end}` : '' },
      { label: 'Other occupants', value: text(s.occupants) },
    ],
    charges: [
      ...row('Rent', `${ordinal(rentDueDay)} of each month`, s.monthlyRent),
      ...extraRows({ extras, rentDueDay }, start && end ? lease : null),
      ...row('Move-in fee', start, s.moveInFee),
      ...row('Security deposit', start, s.deposit),
      ...row('Pet deposit', start, s.petDeposit),
      ...row(
        'Late fee',
        grace ? `After ${grace} ${grace === 1 ? 'day' : 'days'}` : 'After the due date',
        s.lateFee,
      ),
      ...row('Returned payment', 'Each', wizard.returnedPaymentFee),
      ...row('Key replacement', 'Each', wizard.keyFee),
    ],
  };
}

function earlierDetails(s: Record<string, unknown>): LeaseFact[] {
  const wizard = record(s.wizard);
  const days = text(wizard.renewalNoticeDays);
  const type = text(wizard.leaseType).replaceAll('-', ' ');
  const home = { SINGLE_UNIT: 'Single home', MULTI_UNIT: 'Multi-unit building' };
  return [
    { label: 'Lease type', value: type.replace(/^./, (letter) => letter.toUpperCase()) },
    { label: 'Renewal notice', value: days && `${days} days` },
    { label: 'First month prorated', value: yesNo(s.prorateFirstMonth) },
    {
      label: 'Tenant pays',
      value: Array.isArray(wizard.tenantUtilities) ? wizard.tenantUtilities.join(', ') : '',
    },
    { label: 'Assigned parking', value: yesNo(wizard.assignedParking) },
    {
      label: 'Property type',
      value: home[wizard.propertyType as keyof typeof home] ?? text(wizard.propertyType),
    },
    { label: 'Year built', value: text(wizard.yearBuilt) },
    { label: 'Balcony or patio', value: yesNo(wizard.balconyPatio) },
    { label: 'Shared laundry', value: yesNo(wizard.sharedLaundry) },
    { label: 'Flood zone', value: yesNo(wizard.floodZone) },
    { label: 'Landlord address', value: text(wizard.lessorAddress) },
    { label: 'Landlord phone', value: text(wizard.lessorPhone) },
  ].filter((fact) => fact.value);
}

/** Wording that used to sit beside the template: ticked options and free text. */
function earlierTerms(s: Record<string, unknown>): AgreementTerm[] {
  const wizard = record(s.wizard);
  const selected = record(s.selectedText);
  const picked = (group: string, section: TemplateSection) =>
    list(selected[group]).map((item, index) => ({
      id: `${group}-${index}`,
      section,
      title: text(item.label),
      body: text(item.description),
    }));
  const typed = (key: string, section: TemplateSection, title: string) =>
    text(wizard[key]) ? [{ id: key, section, title, body: text(wizard[key]) }] : [];
  return [
    ...picked('options', 'CLAUSE'),
    ...picked('clauses', 'CLAUSE'),
    ...typed('customClause', 'CLAUSE', 'Additional clause'),
    ...picked('rules', 'RULE'),
    ...typed('customRules', 'RULE', 'Additional rules'),
    ...picked('disclosures', 'DISCLOSURE'),
  ];
}

export function agreementDocument(snapshot: unknown): AgreementDocument {
  const s = record(snapshot);
  const wizard = record(s.wizard);
  // From here on a lease carries everything it says in its draft.
  const one = wizard.flow === 2;
  const agreed = list(record(s.termsSnapshot).items)
    .filter((item) => item.included !== false)
    .map((item, index): AgreementTerm => ({
      id: text(item.id) || `term-${index}`,
      section: SECTIONS.find((section) => section === item.section) ?? 'CLAUSE',
      title: text(item.title),
      body: readable(text(item.body)),
      ...(item.bold === true ? { bold: true } : {}),
    }));
  // Its own end date: how far a month-to-month lease's first rent goes has been worked out otherwise.
  const end = text(s.endDate).slice(0, 10);
  const draft = one ? coerceDraft(wizard) : null;
  const summary = draft
    ? leaseSummary({ ...draft, endDate: end || draft.endDate })
    : earlierSummary(s);
  return {
    landlord: summary.facts.find((fact) => fact.label === 'Landlord')?.value ?? '',
    summary,
    details: one ? [] : earlierDetails(s),
    terms: one ? agreed : [...agreed, ...earlierTerms(s)],
    addendums: list(s.addendums).map((file) => ({
      id: text(file.documentId),
      name: text(file.name),
      mimeType: text(file.mimeType),
      sha256: text(file.sha256),
    })),
  };
}

/** The terms of one section, in the order they are numbered. */
export const termsIn = <T extends { section: TemplateSection }>(
  terms: T[],
  section: TemplateSection,
) => terms.filter((term) => term.section === section);
