import type { Prisma } from '@prisma/client';
import { AREAS, type Area } from '@/lib/auth/areas';
import { TABLES, type Secrets } from './secrets';

/**
 * Whose work every table of a landlord is, so that what a helper is told can be compared with it:
 * nothing of what is only in tables, rows or columns of somebody else's work.
 */
type Row = Record<string, unknown>;
/** One of these areas is enough. `managers`: none of them is. */
type Whose = readonly Area[] | 'managers';

const ALL = AREAS;
const MONEY: Whose = ['MONEY'];
const LEASING: Whose = ['LEASING'];
const REPAIRS: Whose = ['REPAIRS'];
const RENT: Whose = ['LEASING', 'MONEY'];

type Rows = Map<string, Row[]>;
const TABLE: Record<string, Whose | ((row: Row, rows: Rows) => Whose)> = {
  // The homes, who lives there, and what their rooms were like.
  Organization: ALL,
  CompanyLogo: ALL,
  Property: ALL,
  Unit: ALL,
  Tenant: ALL,
  Lease: ALL,
  LeaseTenant: ALL,
  FormerTenant: LEASING,
  ConditionReport: ALL,
  ConditionRoom: ALL,
  ConditionEntry: ALL,
  // Owners sign the leases.
  User: ({ role }) => (role === 'OWNER' ? LEASING : ALL),
  Document: (row, rows) => {
    const isOne = (table: string, column: string) =>
      rows.get(table)!.some((other) => other[column] === row.id);
    if (row.expenseId || row.depositDeductionId || isOne('DepositReturn', 'letterId')) return MONEY;
    if (isOne('MaintenancePhoto', 'documentId')) return REPAIRS;
    if (row.conditionEntryId) return ALL;
    return row.leaseId || row.messageId || row.houseRuleId || row.kind !== 'PHOTO' ? LEASING : ALL;
  },

  MaintenanceRequest: REPAIRS,
  MaintenancePhoto: REPAIRS,
  MaintenanceEvent: REPAIRS,
  Vendor: REPAIRS,

  LeaseAgreement: LEASING,
  LeaseAgreementFile: LEASING,
  LeaseAgreementParty: LEASING,
  LeaseTemplate: LEASING,
  LeaseTemplateVersion: LEASING,
  LeaseTemplateItem: LEASING,
  LeaseDraft: LEASING,
  // What was done about money is told on the lease to whoever keeps the books as well.
  LeaseEvent: ({ area }) => (area ? 'managers' : LEASING),
  RenewalOffer: LEASING,
  // Everybody knows what is noted about the homes, but not about who lives there.
  Note: ({ propertyId }) => (propertyId ? ALL : LEASING),
  Conversation: LEASING,
  ConversationTenant: LEASING,
  ConversationReader: LEASING,
  ConversationMessage: LEASING,
  Message: LEASING,
  HouseRule: LEASING,
  Application: LEASING,
  ApplicationGroup: LEASING,
  ApplicationInvitation: LEASING,
  ApplicationInvitationAttempt: LEASING,
  ScreeningConsent: LEASING,
  ScreeningReport: LEASING,
  Listing: LEASING,
  ListingPhoto: LEASING,
  ListingQuestion: LEASING,

  Charge: MONEY,
  Payment: MONEY,
  PaymentMethod: MONEY,
  Autopay: MONEY,
  AutopayRun: MONEY,
  Payout: MONEY,
  Expense: MONEY,
  RepeatingCost: MONEY,
  OtherIncome: MONEY,
  RepeatingIncome: MONEY,
  Mortgage: MONEY,
  PropertyValue: MONEY,
  LoanInterest: MONEY,
  DepositReturn: MONEY,
  DepositDeduction: MONEY,
  RoiAnalysisState: MONEY,
  PropertyRoiProvenance: MONEY,
  PaymentReminderPreview: MONEY,
  PaymentReminderAttempt: MONEY,

  EmailDelivery: 'managers',
  ProviderConnection: 'managers',
  WebhookEvent: 'managers',
  PaymentAccount: 'managers',
};
/** Columns that are other people's business than the rest of their table. */
const COLUMN: Record<string, Whose | ((row: Row) => Whose)> = {
  'Organization.minIncomeTimes': LEASING,
  // Whoever keeps the books pays the owners.
  'User.name': ({ role }) => (role === 'OWNER' ? RENT : ALL),
  // An email somebody doesn't use any more is their own business.
  'User.emailChange': 'managers',
  'Property.purchasePrice': MONEY,
  'Property.downPayment': MONEY,
  'Property.loanAmount': MONEY,
  'Property.buildingValue': MONEY,
  'Property.roiInputs': MONEY,
  'Unit.listedRent': RENT,
  'Unit.marketRent': RENT,
  'Tenant.emergencyContactName': LEASING,
  'Tenant.emergencyContactPhone': LEASING,
  'Tenant.emergencyContactRelationship': LEASING,
  'Lease.monthlyRent': RENT,
  'Lease.rentSteps': RENT,
  'Lease.rentExtras': RENT,
  'Lease.deposit': RENT,
  'Lease.lateFee': RENT,
  'Lease.moveInFee': RENT,
  'Lease.petDeposit': RENT,
  'Lease.termsSnapshot': LEASING,
  'Lease.occupants': LEASING,
  'Lease.takenRent': MONEY,
  'Lease.comingRent': MONEY,
  'Lease.lateFeesOff': MONEY,
  'Lease.lateFeesFrom': MONEY,
  'Lease.onlineOff': MONEY,
};

type Client = Pick<Prisma.TransactionClient, '$queryRawUnsafe'>;
type Found = { ids: Set<string>; amounts: Set<string>; texts: Set<string> };
const nothing = (): Found => ({ ids: new Set(), amounts: new Set(), texts: new Set() });

/** Every text in a value, however deep. */
function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(textsIn);
  return [];
}

/** What of a landlord's is not for somebody with this one area. */
export async function closedTo(
  client: Client,
  { organizationId, word }: { organizationId: string; word: string },
  area: Area,
): Promise<Secrets> {
  const rows: Rows = new Map();
  for (const { name, table, org } of TABLES)
    rows.set(
      name,
      (
        await client.$queryRawUnsafe<{ row: Row }[]>(
          `SELECT to_jsonb(t) AS row FROM ${table} t WHERE ${org} = $1`,
          organizationId,
        )
      ).map(({ row }) => row),
    );
  const theirs = nothing();
  const closed = nothing();
  for (const { name, amounts } of TABLES) {
    const whose = TABLE[name];
    if (!whose) throw new Error(`Say whose work ${name} is.`);
    for (const row of rows.get(name)!) {
      const ofRow = typeof whose === 'function' ? whose(row, rows) : whose;
      for (const [column, value] of Object.entries(row)) {
        const own = COLUMN[`${name}.${column}`] ?? ofRow;
        const of = typeof own === 'function' ? own(row) : own;
        const to = of !== 'managers' && of.includes(area) ? theirs : closed;
        if (column === 'id') to.ids.add(String(value));
        else if (amounts.includes(column)) {
          if (Number(value) > 100 && Number(value) % 1) to.amounts.add(Number(value).toFixed(2));
        } else
          for (const text of textsIn(value))
            if (text.includes(word)) to.texts.add(text.toLowerCase());
      }
    }
  }
  const only = (kind: keyof Found) => [...closed[kind]].filter((one) => !theirs[kind].has(one));
  // What is a part of a text that they may read is no secret, nor what is put together from some,
  // as the name of a home is: “Court · Unit 5A”.
  const read = [...theirs.texts, 'unit'].sort((a, b) => b.length - a.length);
  const news = (text: string) =>
    !read.some((one) => one.includes(text)) &&
    /[a-z0-9]/.test(read.reduce((rest, one) => rest.replaceAll(one, ''), text));
  return { word, texts: only('texts').filter(news), ids: only('ids'), amounts: only('amounts') };
}
