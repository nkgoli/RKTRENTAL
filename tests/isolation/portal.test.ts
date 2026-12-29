import './mocks';
import { SIGNATURE_CONSENT_VERSION } from '@/lib/esign/service';
import { highestRent, rentTerms } from '@/lib/ledger/core';
import { loadTenantPayView } from '@/lib/tenant-pay';
import { db } from './frame';
import type { Office } from './landlord';
import { helpers, type Person } from './mix';
import { form, get, keepsLandlordsApart, params, post, suite } from './suite';

/** Anybody who rents. */
const tenants: Person[] = ['tenant', 'neighbor'];
/** Who may read what belongs to the lease that Tess and Oscar signed. */
const parties: Person[] = ['manager', 'tenant', 'owner'];

/** What Tess pays, as her page asks for it. */
const rent = async (of: Office) => {
  const lease = await db.lease.findUniqueOrThrow({ where: { id: of.lease.signed } });
  const view = await loadTenantPayView(lease.organizationId, of.tenant.tess, new Date());
  return form({
    leaseId: of.lease.signed,
    asked: view?.asked ?? '',
    amount: '50',
    paymentMethodId: of.method.card,
    confirmPayment: 'yes',
  });
};
const photo = () =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, 0xfe]), 'plain'], 'plain.jpg', {
    type: 'image/jpeg',
  });

keepsLandlordsApart([
  suite('email-notices', () => import('@/components/shell/email-notices'), helpers, {
    setEmailNoticesAction: { works: ['manager', ...tenants], send: () => [false] },
  }),
  suite('home', () => import('@/app/(tenant)/home/actions'), [], {
    answerOfferAction: { works: ['tenant'], send: (of) => [of.offer, 'agreed'] },
  }),
  suite('pay/submit', () => import('@/app/(tenant)/pay/submit/route'), [], {
    POST: { works: ['tenant'], send: async (of) => [post('/pay/submit', await rent(of))] },
  }),
  suite('pay/methods/new', () => import('@/app/(tenant)/pay/methods/new/route'), [], {
    GET: { nobodys: 'Whoever asks is led to where they add something of their own.' },
  }),
  suite('pay/methods/added', () => import('@/app/(tenant)/pay/methods/added/route'), [], {
    GET: { works: tenants, send: () => [get('/pay/methods/added', { method: 'card' })] },
  }),
  suite('pay/methods/remove', () => import('@/app/(tenant)/pay/methods/remove/route'), [], {
    POST: {
      works: ['tenant'],
      send: (of) => [post('/pay/methods/remove', form({ method: of.method.bank }))],
    },
  }),
  suite('pay/autopay/submit', () => import('@/app/(tenant)/pay/autopay/submit/route'), [], {
    POST: [
      {
        works: ['tenant'],
        send: async (of) => {
          const lease = await db.lease.findUniqueOrThrow({ where: { id: of.lease.signed } });
          return [
            post(
              '/pay/autopay/submit',
              form({
                home: of.unit.signed,
                // With what is charged every month besides the rent.
                rent: String(highestRent(rentTerms(lease), new Date())),
                paymentMethodId: of.method.bank,
                early: '1',
              }),
            ),
          ];
        },
      },
      {
        works: ['tenant'],
        send: (of) => [post('/pay/autopay/submit', form({ home: of.unit.signed, stop: 'yes' }))],
      },
    ],
  }),
  suite('lease/photos/[id]', () => import('@/app/(tenant)/lease/photos/[id]/route'), [], {
    GET: {
      works: ['tenant'],
      send: (of) => [get('/lease/photos/x'), params({ id: of.file.leak })],
    },
  }),
  suite('repairs/submit', () => import('@/app/(tenant)/repairs/submit/route'), [], {
    POST: {
      works: tenants,
      send: () => [
        post(
          '/repairs/submit',
          form({
            category: 'Water',
            where: 'Kitchen',
            entry: 'key',
            urgency: 'NORMAL',
            description: 'The tap drips.',
            photos: photo(),
          }),
        ),
      ],
    },
  }),
  suite('repairs/comment', () => import('@/app/(tenant)/repairs/comment/route'), [], {
    POST: {
      works: ['tenant'],
      send: (of) => [post('/repairs/comment', form({ requestId: of.repair, comment: 'Thanks' }))],
    },
  }),
  suite(
    'api/payment-reminders/preferences',
    () => import('@/app/api/payment-reminders/preferences/route'),
    [],
    {
      PATCH: {
        works: tenants,
        send: () => [
          post(
            '/api/payment-reminders/preferences',
            { emailRemindersEnabled: false, smsRemindersEnabled: false },
            'PATCH',
          ),
        ],
      },
    },
  ),
  suite(
    'api/auth/leases/[leaseId]',
    () => import('@/app/(auth)/api/auth/leases/[leaseId]/route'),
    ['leasing'],
    {
      GET: {
        works: ['manager', 'tenant'],
        tells: /"leaseId"/,
        send: (of) => [get('/api/auth/leases/x'), params({ leaseId: of.lease.signed })],
      },
    },
  ),
  suite(
    'api/leases/[id]/signing',
    () => import('@/app/api/leases/[id]/signing/route'),
    ['leasing'],
    {
      GET: [
        {
          works: parties,
          send: (of) => [get('/api/leases/x/signing'), params({ id: of.lease.signed })],
        },
        {
          works: ['manager', 'owner'],
          send: (of) => [get('/api/leases/x/signing'), params({ id: of.lease.sent })],
        },
      ],
      POST: {
        works: ['owner'],
        send: (of) => [
          post('/api/leases/x/signing', {
            agreementId: of.agreement.id,
            snapshotHash: of.agreement.hash,
            fullName: 'Nora New',
            email: of.email.owner,
            phone: '(512) 555-0150',
            consent: true,
            consentVersion: SIGNATURE_CONSENT_VERSION,
          }),
          params({ id: of.lease.sent }),
        ],
      },
    },
  ),
  suite('accounts', () => import('@/app/(auth)/accounts/actions'), [], {
    // With an account of theirs. Nobody here has two.
    openAccountAction: {
      works: [],
      send: (of) => [form({ account: of.user.manager, next: '/dashboard' })],
    },
  }),
  suite('sign-in', () => import('@/app/(auth)/sign-in/actions'), [], {
    signInAction: { nobodys: 'Whoever has the password of an account is let into it.' },
  }),
  suite('sign-out', () => import('@/app/(auth)/sign-out/actions'), [], {
    signOutAction: { nobodys: 'It only forgets who is signed in.' },
  }),
  suite('recover', () => import('@/app/(auth)/recover/actions'), [], {
    requestRecoveryAction: { nobodys: 'The link goes to the address, whoever has asked for it.' },
    resetPasswordAction: { nobodys: 'Whoever has the link has got it by email.' },
  }),
  suite('welcome/[token]', () => import('@/app/(auth)/welcome/[token]/actions'), [], {
    chooseFirstPasswordAction: { nobodys: 'Whoever has the link has got it by email.' },
  }),
  suite('sign-up', () => import('@/app/(auth)/sign-up/actions'), [], {
    signUpAction: { nobodys: 'The link goes to the address, whoever has asked for it.' },
  }),
  suite('sign-up/[token]', () => import('@/app/(auth)/sign-up/[token]/actions'), [], {
    createAccountAction: { nobodys: 'It makes a landlord of their own.' },
  }),
]);
