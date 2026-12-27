import './mocks';
import { emptyDraft } from '@/lib/lease-create/types';
import { startingFees } from '@/lib/lease-create/fees';
import { addMonths } from '@/lib/ledger';
import { smallLease } from '../lease-create/small-lease';
import type { Office } from './landlord';
import { form, keepsLandlordsApart, suite } from './suite';

const firstOf = (of: Office, months: number) => `${addMonths(of.month.now, months)}-01`;
const terms = (from: string, until: string) => ({
  startDate: from,
  endDate: until,
  monthlyRent: '1450',
  deposit: '1300',
  lateFee: '50',
  graceDays: '3',
});

/** A lease as somebody writes it who knows nothing about others but their ids. */
const written = (of: Office, unitId: string, tenantId: string) => ({
  ...emptyDraft(),
  ...startingFees(smallLease(), 'TX', '1500'),
  unitId,
  tenantIds: [tenantId],
  primaryTenantId: tenantId,
  propertyAddress: '1 Plain Street, Austin, TX 78701',
  propertyState: 'TX',
  yearBuilt: 1990,
  tenantNames: 'Nora New',
  lessorName: 'Plain Homes',
  lessorAddress: '2 Plain Street, Austin, TX 78701',
  startDate: of.day.next,
  monthlyRent: '1500',
  deposit: '1500',
  template: { ...smallLease(), id: of.template.published, version: 1 },
});
const step = { step: 5, furthestStep: 5 };
/** The wording is in the lease. The template it comes from may be gone by then. */
const keeps = ['template.published'];
const wording = {
  ...smallLease(),
  name: 'Plain',
  state: 'TX',
  values: {},
  labels: {},
  ignored: [],
};

keepsLandlordsApart([
  suite('leases', () => import('@/app/(manager)/leases/actions'), ['leasing'], {
    editLeaseAction: { send: (of) => [{}, form({ leaseId: of.lease.begun })] },
    activateLeaseAction: { send: (of) => [{}, form({ leaseId: of.lease.draft })] },
    chargeFromAction: {
      by: ['leasing', 'books'],
      send: (of) => [of.lease.over, firstOf(of, 0)],
    },
    recordNoticeAction: {
      send: (of) => [
        {},
        form({
          leaseId: of.lease.neighbor,
          noticeGivenAt: of.day.today,
          moveOutDate: of.day.last,
        }),
      ],
    },
    deleteDraftLeaseAction: {
      send: (of) => [{}, form({ leaseId: of.lease.draft, returnTo: 'unit' })],
    },
    removeLeaseAction: { send: (of) => [{}, form({ leaseId: of.lease.elsewhere })] },
    terminateLeaseAction: {
      send: (of) => [{}, form({ leaseId: of.lease.neighbor, left: of.day.today })],
    },
  }),
  suite(
    'leases/ending-actions',
    () => import('@/app/(manager)/leases/ending-actions'),
    ['leasing'],
    {
      reopenEndedAction: [
        { send: (of) => [of.lease.gone] },
        // Its deposit statement was sent, which is all that anybody is told.
        { send: (of) => [of.lease.settled], tells: /deposit statement was sent/ },
      ],
      changeLastDayAction: { send: (of) => [of.lease.gone, form({ left: firstOf(of, -4) })] },
      removeNoticeAction: { send: (of) => [of.lease.neighbor] },
    },
  ),
  suite('leases/terms-actions', () => import('@/app/(manager)/leases/terms-actions'), ['leasing'], {
    changeTermsAction: [
      {
        send: (of) => [
          of.lease.elsewhere,
          form({ endDate: of.day.far, lateFee: '40', occupants: 'Nora New' }),
        ],
      },
      // It asks first, as another amount would be owed.
      {
        tells: /"owed":/,
        send: (of) => [of.lease.elsewhere, form({ monthlyRent: '1450', from: 'start' })],
      },
      {
        send: (of) => [
          of.lease.elsewhere,
          form({ monthlyRent: '1450', from: 'start', confirmed: 'yes' }),
        ],
      },
      // Everyone has signed it, and agreed to this in writing.
      {
        send: (of) => [of.lease.signed, form({ graceDays: '4', signatures: 'keep' })],
      },
      { send: (of) => [of.lease.sent, form({ petDeposit: '150' })] },
    ],
    removeRentChangeAction: { send: (of) => [of.lease.elsewhere, firstOf(of, 2)] },
  }),
  suite(
    'leases/people-actions',
    () => import('@/app/(manager)/leases/people-actions'),
    ['leasing'],
    {
      othersToAddAction: { send: (of) => [of.lease.elsewhere] },
      addPersonAction: [
        {
          send: (of) => [
            of.lease.elsewhere,
            form({
              ...{ name: 'Nora New', email: 'nora@people.example', phone: '' },
              ...{ joined: of.day.today, login: 'on' },
            }),
          ],
        },
        {
          send: (of) => [
            of.lease.elsewhere,
            form({ tenant: of.tenant.lone, joined: of.day.today }),
          ],
        },
        // Everyone has signed this one. Another name on it needs their word.
        {
          tells: /"signatures":/,
          send: (of) => [of.lease.signed, form({ tenant: of.tenant.lone, joined: of.day.today })],
        },
        {
          send: (of) => [
            of.lease.signed,
            form({ tenant: of.tenant.lone, joined: of.day.today, signatures: 'keep' }),
          ],
        },
      ],
      moveOutPersonAction: {
        send: (of) => [of.lease.elsewhere, of.tenant.quinn, form({ left: of.day.today })],
      },
      moveOutAllAction: [
        { send: (of) => [of.lease.elsewhere, of.tenant.quinn, form({ left: of.day.today })] },
        { send: (of) => [of.lease.neighbor, of.tenant.ned, form({ left: of.day.today })] },
      ],
      removePersonAction: {
        send: (of) => [of.lease.elsewhere, of.tenant.quinn, form({ signatures: 'again' })],
      },
      putBackPersonAction: { send: (of) => [of.lease.elsewhere, of.tenant.ruth, form({})] },
      changeDaysAction: [
        { send: (of) => [of.lease.elsewhere, of.tenant.quinn, form({ joined: firstOf(of, -3) })] },
        { send: (of) => [of.lease.elsewhere, of.tenant.ruth, form({ left: firstOf(of, -2) })] },
      ],
      makePrimaryAction: { send: (of) => [of.lease.elsewhere, of.tenant.quinn] },
    },
  ),
  suite('leases/home-actions', () => import('@/app/(manager)/leases/home-actions'), ['leasing'], {
    homesToChooseAction: [
      { send: (of) => [of.lease.elsewhere] },
      { send: (of) => [of.lease.draft] },
    ],
    changeHomeAction: [
      { send: (of) => [of.lease.elsewhere, form({ home: of.unit.empty })] },
      // Two that trade places.
      {
        send: (of) => [
          of.lease.elsewhere,
          form({ home: of.unit.neighbor, swap: of.lease.neighbor }),
        ],
      },
      // Everyone has signed this one, for the home it has.
      {
        tells: /"signatures":/,
        send: (of) => [of.lease.signed, form({ home: of.unit.empty })],
      },
      { send: (of) => [of.lease.signed, form({ home: of.unit.empty, signatures: 'keep' })] },
      { send: (of) => [of.lease.draft, form({ home: of.unit.house, listed: 'on' })] },
    ],
  }),
  suite('leases/paper-actions', () => import('@/app/(manager)/leases/paper-actions'), ['leasing'], {
    loadPapersAction: [
      { send: (of) => [of.unit.signed] },
      { send: (of) => [of.unit.draft] },
      { send: (of) => [of.unit.begun] },
    ],
    addPastLeaseAction: [
      {
        send: (of) => [
          of.unit.empty,
          form({
            name: 'Nora New',
            email: 'nora@past.example',
            ...terms(firstOf(of, -30), firstOf(of, -18)),
          }),
        ],
      },
      // The first one of somebody who lives there now.
      {
        send: (of) => [
          of.unit.neighbor,
          form({ tenant: of.tenant.ned, ...terms(firstOf(of, -30), firstOf(of, -18)) }),
        ],
      },
    ],
    signedOnPaperAction: [
      { send: (of) => [of.lease.draft, form({})] },
      { send: (of) => [of.lease.sent, form({ signedOn: of.day.today })] },
      { send: (of) => [of.lease.begun, form({ signedOn: of.day.today })] },
    ],
    notSignedAction: { send: (of) => [of.lease.byHand] },
    takeBackAction: { send: (of) => [of.lease.sent] },
  }),
  suite('leases/[id]', () => import('@/app/(manager)/leases/[id]/actions'), ['leasing'], {
    recordDetailNoticeAction: {
      send: (of) => [{}, form({ leaseId: of.lease.neighbor, noticeGivenAt: of.day.today })],
    },
    activateDetailLeaseAction: { send: (of) => [{}, form({ leaseId: of.lease.draft })] },
    terminateDetailLeaseAction: { send: (of) => [{}, form({ leaseId: of.lease.neighbor })] },
  }),
  suite(
    'leases/[id]/documentActions',
    () => import('@/app/(manager)/leases/[id]/documentActions'),
    ['leasing'],
    {
      renameLeaseDocumentAction: {
        send: (of) => [form({ id: of.file.lease, leaseId: of.lease.signed, name: 'Lease.pdf' })],
      },
    },
  ),
  suite('leases/new', () => import('@/app/(manager)/leases/new/actions'), ['leasing'], {
    saveTemplateFromDraftAction: {
      send: (of) => [{ name: 'Kept', draft: written(of, of.unit.draft, of.tenant.dana) }],
    },
    addStateTemplateAction: { send: () => ['TX'] },
    newTenantAction: [
      {
        send: () => [
          form({ name: 'Nora New', email: 'nora@leases.example', phone: '(512) 555-0147' }),
        ],
      },
      // Somebody whom the other landlord knows as well.
      {
        send: (of) => [form({ name: 'Nora New', email: of.email.tess })],
        tells: /already exists/,
      },
    ],
    saveLeaseDraftAction: [
      {
        keeps,
        send: (of) => [
          {
            ...step,
            leaseId: of.lease.draft,
            draft: written(of, of.unit.draft, of.tenant.dana),
          },
        ],
      },
      { keeps, send: (of) => [{ ...step, draft: written(of, of.unit.empty, of.tenant.lone) }] },
      {
        keeps,
        send: (of) => [
          {
            ...step,
            renewId: of.lease.ending,
            draft: {
              ...written(of, of.unit.ending, of.tenant.eve),
              startDate: firstOf(of, 2),
            },
          },
        ],
      },
    ],
    startLeaseAction: {
      keeps,
      send: (of) => [
        {
          leaseId: of.lease.draft,
          draft: written(of, of.unit.draft, of.tenant.dana),
          send: true,
        },
      ],
    },
    prepareSigningAction: { send: (of) => [of.lease.sent] },
    emailSignersAction: { send: (of) => [of.lease.sent] },
    signingStatusAction: { send: (of) => [of.lease.sent], tells: /^"(?!not)/ },
  }),
  suite('leases/templates', () => import('@/app/(manager)/leases/templates/actions'), ['leasing'], {
    loadTemplatesAction: { send: () => [] },
    createTemplateAction: [
      { send: (of) => [{ kind: 'copy', templateId: of.template.published }] },
      { send: () => [{ kind: 'blank' }] },
    ],
    readyTemplateAction: { send: () => [{ kind: 'general' }] },
    saveTemplateDraftAction: {
      send: (of) => [of.template.editing, wording, 1],
    },
    publishTemplateAction: { send: (of) => [of.template.editing, 1] },
    templateVersionsAction: { send: (of) => [of.template.published] },
    templateVersionAction: { send: (of) => [of.template.published, 1] },
    chooseTemplatesAction: { send: (of) => [{ [of.property.house]: of.template.published }] },
    deleteLeaseTemplateAction: { send: (of) => [of.template.editing] },
  }),
]);
