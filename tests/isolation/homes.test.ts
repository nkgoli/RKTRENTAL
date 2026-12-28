import './mocks';
import { addMonths } from '@/lib/ledger';
import type { Office } from './landlord';
import { helpers } from './mix';
import { form, keepsLandlordsApart, suite } from './suite';

const property = {
  name: 'Plain House',
  type: 'MULTI_UNIT',
  street: '1 Plain Street',
  city: 'Austin',
  state: 'TX',
  postalCode: '78701',
};
const unit = { number: '9Z', status: 'VACANT', bedrooms: '2', listedRent: '1500' };
const photo = () =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, 0xfe]), 'plain'], 'plain.jpg', {
    type: 'image/jpeg',
  });
const repair = { title: 'Door squeaks', description: 'In the hall', priority: 'HIGH' };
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
    createMaintenanceAction: {
      send: (of) => [
        form({ ...repair, unitId: of.unit.signed, tenantId: of.tenant.tess, photo: photo() }),
      ],
    },
    assignMaintenanceAction: {
      send: (of) => [form({ requestId: of.repair, vendorId: of.vendor.wires })],
    },
    setMaintenanceStatusAction: {
      send: (of) => [form({ requestId: of.repair, status: 'IN_PROGRESS' })],
    },
    commentMaintenanceAction: {
      send: (of) => [form({ requestId: of.repair, comment: 'On my way' })],
    },
    uploadMaintenancePhotoAction: {
      send: (of) => [form({ requestId: of.repair, photo: photo() })],
    },
  }),
  suite(
    'properties/[id]/maintenance',
    () => import('@/app/(manager)/properties/[id]/maintenance/actions'),
    ['repairs'],
    {
      createPropertyMaintenanceAction: {
        send: (of) => [
          of.property.court,
          of.unit.signed,
          form({ ...repair, unitId: of.unit.signed, tenantId: of.tenant.tess }),
        ],
      },
      assignPropertyMaintenanceAction: {
        send: (of) => [
          of.property.court,
          of.unit.signed,
          form({ requestId: of.repair, vendorId: of.vendor.wires }),
        ],
      },
      statusPropertyMaintenanceAction: {
        send: (of) => [
          of.property.court,
          of.unit.signed,
          form({ requestId: of.repair, status: 'DONE' }),
        ],
      },
      commentPropertyMaintenanceAction: {
        send: (of) => [
          of.property.court,
          of.unit.signed,
          form({ requestId: of.repair, comment: 'On my way' }),
        ],
      },
      photoPropertyMaintenanceAction: {
        send: (of) => [
          of.property.court,
          of.unit.signed,
          form({ requestId: of.repair, photo: photo() }),
        ],
      },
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
    addNoteAction: {
      send: (of) => [of.tenant.tess, { errors: {} }, form({ body: 'Has a cat' })],
    },
    inviteTenantAction: [
      { send: (of) => [of.tenant.lone] },
      { send: (of) => [of.tenant.lone, true] },
    ],
    moveInAction: { send: (of) => [of.tenant.dana, form({ leaseId: of.lease.draft })] },
    moveOutAction: {
      send: (of) => [of.tenant.ned, form({ leaseId: of.lease.neighbor, left: of.day.today })],
    },
  }),
  suite('own-details', () => import('@/app/(manager)/own-details'), helpers, {
    saveOwnDetailsAction: {
      send: () => [{ name: 'Nora New', company: 'Plain Homes', phone: '(512) 555-0149' }],
    },
  }),
]);
