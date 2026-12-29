import './mocks';
import { form, get, keepsLandlordsApart, params, post, suite } from './suite';

const KEY = '3f0f6d8e-2b1c-4f5a-9d3e-6a7b8c9d0e1f';
const report = { income: '5000', credit: '710', background: 'clear', evictions: 'clear' };
/** Whoever made the report on somebody who is declined. */
const made = { company: 'on', name: 'Clearview', address: '1 Main St', phone: '5125550100' };

keepsLandlordsApart([
  suite('leasing', () => import('@/app/(manager)/leasing/actions'), ['leasing'], {
    loadLeasingAction: { send: (of) => [of.unit.vacant] },
    loadMarketAction: { send: (of) => [of.unit.vacant], tells: /"lowCents"/ },
    loadListingAction: { send: (of) => [of.unit.vacant] },
    saveListingAction: [
      {
        send: (of) => [
          of.unit.vacant,
          form({
            rent: '1800',
            text: 'As good as new.',
            showsAddress: 'on',
            photos: of.file.view,
          }),
        ],
      },
      // One that has none yet.
      { send: (of) => [of.unit.empty, form({ rent: '1800', deposit: '1800' })] },
    ],
    closeListingAction: { send: (of) => [of.unit.vacant] },
    answerQuestionAction: { send: (of) => [of.question, true] },
    removeQuestionAction: { send: (of) => [of.question] },
    homesToLetAction: [{ send: () => [] }, { send: (of) => [of.unit.vacant] }],
    saveApplicationAction: [
      {
        send: (of) => [
          null,
          form({ name: 'Nora New', home: of.unit.vacant, appliedOn: of.day.today }),
        ],
      },
      {
        send: (of) => [
          of.application.toScreen,
          form({ name: 'Nora New', home: of.unit.vacant, appliedOn: of.day.today }),
        ],
      },
      // To another home, with whoever applied with them.
      {
        send: (of) => [
          of.application.inReview,
          form({ name: 'Nora New', home: of.unit.empty, appliedOn: of.day.today }),
        ],
      },
    ],
    withdrawAction: [
      { send: (of) => [of.application.toScreen] },
      { send: (of) => [of.application.chosen] },
    ],
    reopenAction: [
      { send: (of) => [of.application.declined] },
      { send: (of) => [of.application.withdrawn] },
    ],
    loadApplicationRemovalAction: {
      send: (of) => [of.application.inReview],
      tells: /1 screening report/,
    },
    deleteApplicationAction: [
      { send: (of) => [of.application.toScreen, []] },
      { send: (of) => [of.application.inReview, ['1 screening report']] },
    ],
    removeReportAction: { send: (of) => [of.application.inReview] },
    chooseAction: [
      { send: (of) => [of.application.inReview, true] },
      { send: (of) => [of.application.chosen, false] },
    ],
    screenAction: { send: (of) => [of.application.toScreen] },
    saveReportAction: {
      send: (of) => [of.application.toScreen, form({ ...report, agreed: 'on' })],
    },
    declineFormAction: { send: (of) => [[of.application.inReview, of.application.toScreen]] },
    declineAction: [
      {
        send: (of) => [[of.application.inReview], form({ ...made, reason: 'income', email: 'on' })],
      },
      {
        send: (of) => [
          [of.application.inReview, of.application.toScreen],
          form({ ...made, reason: 'rented' }),
        ],
      },
    ],
    sendLetterAction: { send: (of) => [of.application.declined] },
    saveRulesAction: { send: () => [form({ income: '3', credit: '650' })] },
    inviteAction: {
      send: (of) => [
        of.unit.vacant,
        KEY,
        form({ name: 'Nora New', email: 'nora@leasing.example' }),
      ],
    },
    saveInvitationAction: {
      send: (of) => [
        of.invitation.id,
        form({ name: 'Nora New', email: 'nora@corrected.example', home: of.unit.empty }),
      ],
    },
    withdrawInvitationAction: { send: (of) => [of.invitation.id] },
    writeLeaseAction: [
      { send: (of) => [of.unit.vacant, {}] },
      { send: (of) => [of.unit.vacant, { [of.application.chosen]: of.tenant.zoe }] },
    ],
    sendOfferAction: {
      send: (of) => [of.lease.ending, form({ rent: '1500', until: of.day.far, email: 'on' })],
    },
    remindOfferAction: { send: (of) => [of.offer] },
    answerOfferAction: { send: (of) => [of.offer, 'agreed', null] },
    withdrawOfferAction: { send: (of) => [of.offer, null, form({ email: 'on' })] },
  }),
  suite('applications', () => import('@/app/(manager)/applications/actions'), ['leasing'], {
    requestScreening: {
      send: (of) => [
        form({
          applicationId: of.application.toScreen,
          propertyId: of.property.court,
          unitId: of.unit.vacant,
        }),
      ],
    },
    approveApplicant: { send: (of) => [form({ applicationId: of.application.inReview })] },
  }),
  suite('applications/result', () => import('@/app/(manager)/applications/result/route'), [], {
    // It only says again what it was told.
    GET: {
      works: [],
      send: (of) => [
        get('/applications/result', {
          applicant: of.application.chosen,
          propertyId: of.property.court,
          unitId: of.unit.vacant,
          notice: 'screening',
        }),
      ],
    },
  }),
  suite(
    'api/applications/[id]/promote',
    () => import('@/app/api/applications/[id]/promote/route'),
    ['leasing'],
    {
      POST: [
        {
          send: (of) => [
            post('/api/applications/x/promote', {}),
            params({ id: of.application.chosen }),
          ],
        },
        {
          send: (of) => [
            post('/api/applications/x/promote', { existingTenantId: of.tenant.zoe }),
            params({ id: of.application.chosen }),
          ],
        },
      ],
    },
  ),
  suite(
    'api/applications/invitations',
    () => import('@/app/api/applications/invitations/route'),
    ['leasing'],
    {
      POST: {
        send: (of) => [
          post('/api/applications/invitations', {
            fullName: 'Nora New',
            email: 'nora@invitations.example',
            propertyId: of.property.court,
            unitId: of.unit.vacant,
            requestKey: KEY,
          }),
        ],
      },
    },
  ),
  suite(
    'api/applications/invitations/[id]',
    () => import('@/app/api/applications/invitations/[id]/route'),
    ['leasing'],
    {
      POST: [
        {
          send: (of) => [
            post('/api/applications/invitations/x', {
              intent: 'send',
              generation: 1,
              requestKey: KEY,
            }),
            params({ id: of.invitation.id }),
          ],
        },
        {
          send: (of) => [
            post('/api/applications/invitations/x', {
              intent: 'renew',
              generation: 1,
              requestKey: KEY,
            }),
            params({ id: of.invitation.expired }),
          ],
        },
      ],
    },
  ),
  suite('api/applications/submit', () => import('@/app/api/applications/submit/route'), [], {
    POST: { nobodys: 'Whoever has the link of an invitation applies with it, without a login.' },
  }),
  suite('notifications', () => import('@/app/(manager)/notifications/actions'), ['books'], {
    openReminder: { send: (of) => [of.lease.signed] },
    previewReminder: {
      send: (of) => [
        of.lease.signed,
        'EMAIL',
        { recipients: [{ tenantId: of.tenant.tess, subject: 'Rent', body: 'Please pay.' }] },
      ],
    },
    // Only whoever has looked at a reminder sends it, and this one was the manager.
    dispatchReminder: { by: [], send: (of) => [of.preview, KEY] },
    reminderHistory: { send: (of) => [of.lease.neighbor] },
    reconcileReminder: { send: (of) => [of.attempt] },
    setRemindersAction: [
      { send: (of) => [of.tenant.tess, 'EMAIL', false] },
      { send: (of) => [of.tenant.tess, 'SMS', false] },
    ],
  }),
  suite(
    'notifications/automatic',
    () => import('@/app/(manager)/notifications/automatic/actions'),
    [],
    {
      setNoticeAction: [{ send: () => ['RENT_DUE', true] }, { send: () => ['RENT_LATE', false] }],
    },
  ),
  suite('api/notifications/outbox', () => import('@/app/api/notifications/outbox/route'), [], {
    GET: { send: () => [] },
  }),
  suite('api/notifications/run', () => import('@/app/api/notifications/run/route'), [], {
    POST: { send: () => [] },
  }),
  suite(
    'api/payment-reminders/preview',
    () => import('@/app/api/payment-reminders/preview/route'),
    ['books'],
    {
      POST: {
        send: (of) => [
          post('/api/payment-reminders/preview', { leaseId: of.lease.signed, channel: 'EMAIL' }),
        ],
      },
    },
  ),
  suite(
    'api/payment-reminders/dispatch',
    () => import('@/app/api/payment-reminders/dispatch/route'),
    [],
    {
      POST: {
        send: (of) => [
          post('/api/payment-reminders/dispatch', { previewId: of.preview, idempotencyKey: KEY }),
        ],
      },
    },
  ),
  suite(
    'api/payment-reminders/history',
    () => import('@/app/api/payment-reminders/history/route'),
    ['books'],
    {
      GET: {
        send: (of) => [get('/api/payment-reminders/history', { leaseId: of.lease.neighbor })],
      },
    },
  ),
  suite(
    'api/payment-reminders/reconcile',
    () => import('@/app/api/payment-reminders/reconcile/route'),
    ['books'],
    {
      POST: {
        send: (of) => [post('/api/payment-reminders/reconcile', { attemptId: of.attempt })],
      },
    },
  ),
  suite('integrations', () => import('@/app/(manager)/integrations/actions'), [], {
    connectAction: {
      send: () => [form({ kind: 'SCREENING', provider: 'checkr', name: 'Checkr' })],
    },
    disconnectAction: {
      send: () => [form({ kind: 'SCREENING', provider: 'transunion', name: 'TransUnion' })],
    },
    saveSettingsAction: {
      send: () => [form({ group: 'comps', radiusMiles: '5', refresh: 'weekly' })],
    },
    saveSettingsInlineAction: {
      send: () => [null, form({ group: 'comps', radiusMiles: '5', refresh: 'weekly' })],
    },
    testEmailAction: { send: () => [] },
  }),
  suite(
    'components/workspace/panels/leasing',
    () => import('@/components/workspace/panels/leasing/actions'),
    ['leasing'],
    {
      saveApplicationSettingsAction: {
        send: (of) => [
          form({
            propertyId: of.property.court,
            unitId: of.unit.vacant,
            defaultPackage: 'smartmove-basic',
            applicantConsent: 'required-before-report',
          }),
        ],
      },
    },
  ),
]);
