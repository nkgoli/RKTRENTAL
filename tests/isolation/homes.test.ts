import './mocks';
import { createEmailCode } from '@/lib/auth/email-code';
import { addMonths } from '@/lib/ledger';
import type { About } from '@/lib/notes/core';
import { db } from './frame';
import type { Office } from './landlord';
import { helpers, type Helper, type Person } from './mix';
import { form, keepsLandlordsApart, PASSWORD, suite } from './suite';

const property = {
  name: 'Plain House',
  type: 'MULTI_UNIT',
  street: '1 Plain Street',
  city: 'Austin',
  state: 'TX',
  postalCode: '78701',
};
const unit = { number: '9Z', status: 'VACANT', bedrooms: '2', listedRent: '1500' };
const signedLease = (of: Office) => ({
  name: 'Nora New',
  email: 'nora@homes.example',
  phone: '',
  monthlyRent: '1500',
  rentDueDay: '1',
  deposit: '1500',
  lateFee: '50',
  graceDays: '3',
  startDate: of.day.next,
  endDate: of.day.far,
  login: 'on',
});
/** What notes are about, one there is about it, and the helpers whose work that is. */
const noted: { about: (of: Office) => About; note: (of: Office) => string; by: Helper[] }[] = [
  { about: (of) => ({ tenantId: of.tenant.tess }), note: (of) => of.note.tenant, by: ['leasing'] },
  { about: (of) => ({ leaseId: of.lease.signed }), note: (of) => of.note.lease, by: ['leasing'] },
  { about: (of) => ({ unitId: of.unit.signed }), note: (of) => of.note.home, by: helpers },
  {
    about: (of) => ({ propertyId: of.property.court }),
    note: (of) => of.note.building,
    by: helpers,
  },
];
const cat = () => form({ body: 'Has a cat' });
const newEmail = 'nora@login.example';
/** What somebody holds who was just sent a code. */
const code = (who: Person) => ({
  send: async (of: Office): Promise<[string, FormData]> => {
    const user = await db.user.findUniqueOrThrow({ where: { id: of.user[who] } });
    const { token, code } = createEmailCode(user, { email: newEmail, proven: false });
    return [token, form({ code })];
  },
  works: [who],
});

keepsLandlordsApart([
  suite('properties', () => import('@/app/(manager)/properties/actions'), [], {
    createPropertyAction: {
      send: (of) => [{}, form({ ...property, unitCount: '2', ownerId: of.user.owner })],
    },
    savePropertyPageAction: {
      send: (of) => [
        {},
        form({
          ...property,
          propertyId: of.property.court,
          ownerId: of.user.otherOwner,
          changedBasics: '["name","ownerId"]',
        }),
      ],
    },
    updatePropertyRoiAction: {
      send: (of) => [
        {},
        form({
          propertyId: of.property.court,
          roiInputs: '{"version":1,"input":{"purchase":{"purchasePrice":500000}},"options":{}}',
        }),
      ],
    },
    createUnitAction: {
      send: (of) => [{}, form({ ...unit, propertyId: of.property.court })],
    },
  }),
  suite('properties/home-actions', () => import('@/app/(manager)/properties/home-actions'), [], {
    loadTodayAction: { by: helpers, send: () => [] },
    loadFactsAction: { send: (of) => [of.unit.empty], tells: /"number":"[^"]+"/ },
    saveFactsAction: { send: (of) => [of.unit.empty, form(unit)] },
    archiveAction: [
      { send: (of) => [{ unitId: of.unit.empty }, true] },
      { send: (of) => [{ propertyId: of.property.house }, true] },
      { send: (of) => [{ propertyId: of.property.archived }, false] },
    ],
    loadRemovalAction: [
      { send: (of) => [{ unitId: of.unit.signed }], tells: /"kept":\["/ },
      { send: (of) => [{ propertyId: of.property.court }], tells: /"kept":\["/ },
    ],
    deletePlaceAction: [
      { send: (of) => [{ unitId: of.unit.empty }, []] },
      { send: (of) => [{ propertyId: of.property.court }, []], tells: /"kept":\["/ },
    ],
    saveRepairAction: [
      {
        by: ['repairs'],
        send: (of) => [
          { unitId: of.unit.signed },
          form({
            title: 'Door squeaks',
            stage: 'DONE',
            day: of.day.today,
            vendor: 'Plain Pipes',
            tenantId: of.tenant.tess,
            cost: '80',
          }),
        ],
      },
      // The hall of a building, and somebody who lives there told of it.
      {
        by: ['repairs'],
        send: (of) => [
          { propertyId: of.property.court },
          form({ title: 'Hall light', stage: 'TODO', day: of.day.today, tenantId: of.tenant.tess }),
        ],
      },
      {
        by: ['repairs'],
        send: (of) => [
          { requestId: of.repair },
          form({
            title: 'Door squeaks',
            stage: 'URGENT',
            day: of.day.today,
            tenantId: of.tenant.tess,
          }),
        ],
      },
    ],
    addTenantsAction: [
      { by: ['leasing'], send: (of) => [of.unit.empty, form(signedLease(of))] },
      // The next lease of somebody who lives there.
      {
        by: ['leasing'],
        send: (of) => [
          of.unit.neighbor,
          form({
            tenant: of.tenant.ned,
            monthlyRent: '1500',
            rentDueDay: '1',
            deposit: '1500',
            graceDays: '3',
            startDate: `${addMonths(of.month.now, 6)}-01`,
            endDate: `${addMonths(of.month.now, 18)}-01`,
          }),
        ],
      },
    ],
  }),
  suite('maintenance', () => import('@/app/(manager)/maintenance/actions'), ['repairs'], {
    saveCommentAction: [
      { send: (of) => [of.comment.his, form({ comment: 'On my way' })] },
      // A helper puts right only what they wrote themselves.
      { by: [], send: (of) => [of.comment.hers, form({ comment: 'On my way' })] },
    ],
    deleteCommentAction: [
      { send: (of) => [of.comment.his] },
      { by: [], send: (of) => [of.comment.hers] },
    ],
    loadRepairRemovalAction: [
      { tells: /1 comment/, send: (of) => [of.shared.id] },
      { send: (of) => [of.repair] },
    ],
    deleteRepairAction: { send: (of) => [of.shared.id, ['1 comment']] },
  }),
  suite(
    'maintenance/vendors',
    () => import('@/app/(manager)/maintenance/vendors/actions'),
    ['repairs'],
    {
      saveVendorAction: [
        { send: () => [null, form({ name: 'Plain Pipes', phone: '(512) 555-0148' })] },
        { send: (of) => [of.vendor.pipes, form({ name: 'Plain Pipes', trade: 'Drains' })] },
      ],
      mergeVendorAction: {
        send: (of) => [of.vendor.pipes, form({ into: of.vendor.wires })],
      },
      deleteVendorAction: { send: (of) => [of.vendor.pipes] },
    },
  ),
  suite('owners', () => import('@/app/(manager)/owners/actions'), [], {
    saveOwnerAction: [
      { send: () => [null, form({ name: 'Nora New', email: 'nora@owners.example' })] },
      {
        send: (of) => [
          of.user.newOwner,
          form({ name: 'Nora New', email: 'nora@owners.example', phone: '(512) 555-0148' }),
        ],
      },
    ],
    inviteOwnerAction: { send: (of) => [of.user.newOwner] },
    removeOwnerAction: { send: (of) => [of.user.newOwner] },
    turnOffOwnerLoginAction: { send: (of) => [of.user.owner] },
    chooseOwnerAction: { send: (of) => [of.property.court, of.user.otherOwner] },
  }),
  suite('team', () => import('@/app/(manager)/team/actions'), [], {
    saveMemberAction: [
      { send: () => [null, form({ name: 'Nora New', email: 'nora@team.example', area: 'MONEY' })] },
      {
        send: (of) => [
          of.user.repairs,
          form({ name: 'Nora New', email: 'nora@team.example', access: 'ALL' }),
        ],
      },
    ],
    inviteMemberAction: { send: (of) => [of.user.newHelper] },
    removeMemberAction: { send: (of) => [of.user.repairs] },
  }),
  suite('tenants', () => import('@/app/(manager)/tenants/actions'), ['leasing'], {
    updateTenantAction: {
      send: (of) => [
        of.tenant.tess,
        { errors: {} },
        form({ name: 'Nora New', email: 'nora@tenants.example' }),
      ],
    },
    turnOffLoginAction: { send: (of) => [of.tenant.tess] },
    loadTenantRemovalAction: { send: (of) => [of.tenant.tess], tells: /1 lease/ },
    deleteTenantAction: [
      { send: (of) => [of.tenant.lone, []] },
      { send: (of) => [of.tenant.tess, []], tells: /1 lease/ },
    ],
    loadMergeChoicesAction: { send: (of) => [of.tenant.lone] },
    mergeTenantAction: { send: (of) => [of.tenant.lone, form({ into: of.tenant.tess })] },
    inviteTenantAction: [
      { send: (of) => [of.tenant.lone] },
      { send: (of) => [of.tenant.lone, true] },
    ],
    moveInAction: { send: (of) => [of.tenant.dana, form({ leaseId: of.lease.draft })] },
    moveOutAction: {
      send: (of) => [of.tenant.ned, form({ leaseId: of.lease.neighbor, left: of.day.today })],
    },
  }),
  suite('notes', () => import('@/components/notes/actions'), helpers, {
    addNoteAction: noted.map(({ about, by }) => ({ send: (of) => [about(of), cat()], by })),
    saveNoteAction: noted.map(({ about, note, by }) => ({
      ...{ send: (of) => [about(of), note(of), cat()], by },
    })),
    deleteNoteAction: noted.map(({ about, note, by }) => ({
      ...{ send: (of) => [about(of), note(of)], by },
    })),
  }),
  suite('own-details', () => import('@/app/(manager)/own-details'), helpers, {
    saveOwnDetailsAction: {
      send: () => [{ name: 'Nora New', phone: '(512) 555-0149' }],
    },
  }),
  suite('own-login', () => import('@/app/(manager)/own-login'), helpers, {
    changePasswordAction: {
      send: () => [form({ current: PASSWORD, chosen: 'another long secret' })],
    },
    askForEmailAction: { send: () => [form({ email: newEmail, password: PASSWORD })] },
    confirmEmailAction: [{ ...code('manager'), by: [] }, ...helpers.map(code)],
  }),
]);
