import { readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { leads, mayOpen, opensTo } from '../../src/lib/auth/areas';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { signInTo } from '../lease-create/editor';
import { completeLandlord, type Office } from './landlord';
import {
  asMember,
  at,
  HELPERS,
  helpers,
  isHelper,
  mixed,
  mixes,
  watched,
  type Helper,
  type Person,
} from './mix';
import { secretsIn, secretsOf, sumsOf, type Secrets } from './secrets';
import { closedTo } from './work';

/**
 * Every page of the finished app, asked for with the ids of another landlord in every place of its
 * address that takes one. What it says, and what its scripts are given, holds nothing of theirs.
 * A landlord's helpers are told nothing of the work of others either, and led to none of it.
 */
type Page = {
  /** Its address, and what is asked for behind the question mark. */
  send?: (of: Office) => { path?: string; query?: Record<string, string> };
  /** The manager, unless others are named. */
  works?: Person[];
  /** The helpers for whom it works as well, where the table of the team's pages doesn't say so. */
  by?: Helper[];
};
/** Has nothing of a landlord, or is meant for whoever has the link to it. */
type Nobodys = { nobodys: string };
/** Is there for everybody, and says of a landlord what they published and nothing else. */
type Everybodys = {
  everybodys: (listing: Office['listing']) => string;
  shows: (keyof Office['listing'])[];
};

const home = (of: Office) => ({ property: of.property.court, unit: of.unit.signed });
const place = (of: Office) => ({ propertyId: of.property.court, unitId: of.unit.signed });
const toLet = (of: Office) => ({ propertyId: of.property.court, unitId: of.unit.vacant });
/** A page of one building, for all of it and for one of its homes. */
const building = (name: string): Page[] => [
  { send: (of) => ({ path: `/properties/${of.property.court}${name}` }) },
  {
    send: (of) => ({
      path: `/properties/${of.property.court}${name}`,
      query: { unit: of.unit.signed },
    }),
  },
];
const pages: Record<string, Page | Page[] | Nobodys | Everybodys> = {
  '/': { nobodys: 'It leads to the first page of whoever asks.' },
  '/accounts': { nobodys: 'It lists the accounts of whoever asks.' },
  '/applications': {
    send: (of) => ({ query: { ...toLet(of), applicant: of.application.chosen } }),
  },
  '/applications/invitations': [
    {},
    { send: (of) => ({ query: { propertyId: of.property.house, unitId: of.unit.house } }) },
  ],
  '/applications/invitations/[id]': {
    send: (of) => ({ path: `/applications/invitations/${of.invitation.id}` }),
  },
  '/applications/send': {
    send: (of) => ({ query: toLet(of) }),
  },
  '/apply/[token]': { nobodys: 'Whoever has the link was invited.' },
  '/apply/[token]/email': { nobodys: 'It shows an email that a sandbox doesn’t send.' },
  '/company': {},
  '/condition': { works: ['tenant'], send: (of) => ({ query: { lease: of.lease.signed } }) },
  '/dashboard': {},
  '/deposit': { works: ['neighbor'], send: (of) => ({ query: { lease: of.lease.settled } }) },
  '/documents': [
    {},
    { send: (of) => ({ query: { ...place(of), file: of.file.lease } }) },
    { send: (of) => ({ query: { propertyId: of.property.court, file: of.file.photo } }) },
  ],
  '/home': { works: ['tenant', 'neighbor'] },
  '/inbox': [
    {},
    { send: (of) => ({ query: { with: of.tenant.tess } }) },
    { send: (of) => ({ query: { with: of.roommates } }) },
    { send: (of) => ({ query: { sent: of.message.everyone } }) },
    { send: () => ({ query: { new: '1' } }) },
    { send: (of) => ({ query: { everyone: of.property.court } }) },
  ],
  '/integrations': {},
  '/lease': [
    { works: ['tenant', 'neighbor'] },
    { works: ['tenant'], send: (of) => ({ query: { lease: of.lease.signed } }) },
  ],
  '/leases': [
    {},
    { send: (of) => ({ query: place(of) }) },
    ...['drafts', 'expiring', 'ended'].map((tab) => ({ send: () => ({ query: { tab } }) })),
  ],
  '/leases/[id]': [
    { send: (of) => ({ path: `/leases/${of.lease.signed}`, query: place(of) }) },
    ...['agreement', 'documents', 'history', 'ledger'].map((tab) => ({
      send: (of: Office) => ({ path: `/leases/${of.lease.signed}`, query: { tab } }),
    })),
    { send: (of) => ({ path: `/leases/${of.lease.draft}`, query: { tab: 'agreement' } }) },
    { send: (of) => ({ path: `/leases/${of.lease.elsewhere}` }) },
    {
      send: (of) => ({
        path: `/leases/${of.lease.neighbor}`,
        query: { record: of.payment.bank },
      }),
    },
  ],
  '/leases/[id]/condition': [
    { send: (of) => ({ path: `/leases/${of.lease.signed}/condition` }) },
    {
      send: (of) => ({ path: `/leases/${of.lease.gone}/condition`, query: { at: 'move-out' } }),
    },
  ],
  '/leases/[id]/deposit': [
    { send: (of) => ({ path: `/leases/${of.lease.gone}/deposit` }) },
    { send: (of) => ({ path: `/leases/${of.lease.settled}/deposit` }) },
  ],
  '/leases/[id]/ledger': [
    {
      send: (of) => ({
        path: `/leases/${of.lease.signed}/ledger`,
        query: { record: of.payment.check },
      }),
    },
    {
      send: (of) => ({ path: `/leases/${of.lease.over}/ledger`, query: { term: of.lease.begun } }),
    },
  ],
  '/leases/new': [
    {},
    { send: (of) => ({ query: { unit: of.unit.vacant, tenant: of.tenant.lone } }) },
    { send: (of) => ({ query: { unit: of.unit.vacant, template: of.template.published } }) },
    { send: (of) => ({ query: { draft: of.lease.draft } }) },
    { send: (of) => ({ query: { renew: of.lease.ending } }) },
    { send: (of) => ({ query: { property: of.property.court } }) },
    {
      send: (of) => ({ query: { applicant: of.application.chosen, unit: of.unit.vacant } }),
    },
    { send: (of) => ({ query: { applicant: of.application.chosen, fresh: '1' } }) },
  ],
  '/leases/rules': {},
  '/leases/templates': {},
  '/leases/templates/[id]': [
    { send: (of) => ({ path: `/leases/templates/${of.template.editing}` }) },
    { send: (of) => ({ path: `/leases/templates/${of.template.published}` }) },
  ],
  '/leasing': [{}, { send: (of) => ({ query: { home: of.unit.vacant } }) }],
  '/maintenance': [{}, { send: (of) => ({ query: place(of) }) }],
  '/maintenance/[id]/edit': [
    { send: (of) => ({ path: `/maintenance/${of.repair}/edit` }) },
    { send: (of) => ({ path: `/maintenance/${of.shared.id}/edit` }) },
  ],
  '/maintenance/new': [
    { send: (of) => ({ query: { ...place(of), tenantId: of.tenant.tess } }) },
    { send: (of) => ({ query: { propertyId: of.property.court, whole: '1' } }) },
  ],
  '/maintenance/vendors': {},
  // A tenant always finds a conversation of their own there.
  '/messages': [
    { works: ['tenant', 'neighbor'] },
    { works: ['tenant', 'neighbor'], send: (of) => ({ query: { with: of.tenant.tess } }) },
  ],
  '/money': { send: (of) => ({ query: { property: of.property.court } }) },
  '/more': {},
  '/notifications': {
    send: (of) => ({ query: { leaseId: of.lease.signed, tenantId: of.tenant.tess } }),
  },
  '/notifications/automatic': {},
  '/owners': {},
  '/pay': [
    { works: ['tenant', 'neighbor'] },
    { works: ['tenant'], send: (of) => ({ query: { method: of.method.bank, now: '1' } }) },
  ],
  '/pay/autopay': [
    { works: ['tenant', 'neighbor'] },
    { works: ['tenant'], send: (of) => ({ query: { home: of.unit.signed } }) },
    {
      works: ['tenant'],
      send: (of) => ({ query: { home: of.unit.signed, method: of.method.bank } }),
    },
  ],
  '/pay/methods': { works: ['tenant', 'neighbor'] },
  '/pay/methods/test': { nobodys: 'It shows the accounts and cards of the test payments.' },
  '/payments': [
    {},
    { send: (of) => ({ query: { ...place(of), record: of.payment.check } }) },
    { send: (of) => ({ query: { record: of.payment.bank } }) },
  ],
  '/payments/settings': {},
  '/properties': [
    {},
    { send: (of) => ({ query: { home: of.unit.signed } }) },
    { send: (of) => ({ query: { look: of.unit.vacant } }) },
  ],
  '/properties/[id]': building(''),
  '/properties/[id]/applications': building('/applications'),
  '/properties/[id]/documents': building('/documents'),
  '/properties/[id]/edit': {
    send: (of) => ({ path: `/properties/${of.property.court}/edit` }),
  },
  '/properties/[id]/leases': building('/leases'),
  '/properties/[id]/listing': building('/listing'),
  '/properties/[id]/maintenance': building('/maintenance'),
  '/properties/[id]/media': building('/media'),
  '/properties/[id]/payments': [
    ...building('/payments'),
    {
      send: (of) => ({
        path: `/properties/${of.property.court}/payments`,
        query: { unit: of.unit.signed, lease: of.lease.signed, record: of.payment.check },
      }),
    },
  ],
  '/properties/[id]/returns': building('/returns'),
  '/properties/[id]/units/[unitId]': {
    send: (of) => ({ path: `/properties/${of.property.court}/units/${of.unit.signed}` }),
  },
  '/properties/archived': {},
  '/properties/new': {},
  '/recover': { nobodys: 'It knows nobody.' },
  '/recover/[token]': { nobodys: 'Whoever has the link has got it by email.' },
  '/rent-analysis': [{}, { send: (of) => ({ query: home(of) }) }],
  '/rent/[landlord]': {
    everybodys: ({ landlord }) => `/rent/${landlord}`,
    shows: ['photo', 'rent'],
  },
  '/rent/[landlord]/[home]': {
    everybodys: ({ landlord, home }) => `/rent/${landlord}/${home}`,
    shows: ['photo', 'rent', 'deposit', 'fee'],
  },
  '/rent/[landlord]/[home]/apply': {
    everybodys: ({ landlord, home }) => `/rent/${landlord}/${home}/apply`,
    shows: ['photo', 'rent'],
  },
  '/rent/[landlord]/[home]/ask': {
    everybodys: ({ landlord, home }) => `/rent/${landlord}/${home}/ask`,
    shows: ['photo', 'rent'],
  },
  '/rent-comps': [{}, { send: (of) => ({ query: { unit: of.unit.vacant } }) }],
  '/repairs': { works: ['tenant', 'neighbor'] },
  '/repairs/new': { works: ['tenant', 'neighbor'] },
  '/returns': [
    {},
    { send: (of) => ({ query: { property: of.property.court, mortgage: of.mortgage } }) },
  ],
  '/roi-analysis': [{}, { send: (of) => ({ query: { property: of.property.court } }) }],
  '/sandbox/mail/[id]': { send: (of) => ({ path: `/sandbox/mail/${of.mail}` }) },
  '/sign': { works: ['owner'] },
  '/sign-in': { nobodys: 'It knows nobody.' },
  '/sign-out': { nobodys: 'It knows nobody.' },
  '/sign-up': { nobodys: 'It knows nobody.' },
  '/sign-up/[token]': { nobodys: 'Whoever has the link has got it by email.' },
  '/sign-up/[token]/email': { nobodys: 'It shows an email that a sandbox has kept.' },
  '/sign/leases/[id]': [
    { works: ['owner'], send: (of) => ({ path: `/sign/leases/${of.lease.sent}` }) },
    {
      works: ['manager', 'tenant', 'owner'],
      by: ['leasing'],
      send: (of) => ({ path: `/sign/leases/${of.lease.signed}` }),
    },
  ],
  '/taxes': [{}, { send: (of) => ({ query: { property: of.property.court } }) }],
  '/team': {},
  '/tenants': [
    {},
    { send: (of) => ({ query: { property: of.property.court } }) },
    { send: (of) => ({ query: { view: 'status', property: of.property.court } }) },
    { send: () => ({ query: { view: 'status', period: 'upcoming' } }) },
  ],
  '/tenants/[id]': [
    { send: (of) => ({ path: `/tenants/${of.tenant.tess}` }) },
    { send: (of) => ({ path: `/tenants/${of.tenant.tess}`, query: { edit: '1', record: '' } }) },
    // One of several on a lease, and one who has left the others.
    { send: (of) => ({ path: `/tenants/${of.tenant.quinn}` }) },
    { send: (of) => ({ path: `/tenants/${of.tenant.ruth}` }) },
  ],
  '/ui': { nobodys: 'It shows the parts that pages are made of.' },
  '/welcome/[token]': { nobodys: 'Whoever has the link has got it by email.' },
};

const PASSWORD = 'NeverMixed#2026';
const everybody: Person[] = ['manager', ...helpers, 'tenant', 'neighbor', 'owner'];
const client = connect();
let ours: Office;
let theirs: Office;
let secrets: Secrets;
/** What each helper of theirs is not to be told. */
const closed = new Map<Person, Secrets>();
let before: Map<string, string>;
let signedOut: APIRequestContext;
const signedIn = new Map<string, APIRequestContext>();
const as = (of: Office, who: Person) => signedIn.get(of.user[who])!;

test.beforeAll(async ({ browser, playwright, baseURL }) => {
  test.setTimeout(180_000);
  const passwordHash = await hashPassword(PASSWORD);
  const landlord = async (word: string) => {
    const of = await completeLandlord(client, word, new Date(), passwordHash);
    const { organizationId } = of;
    // The server looks for things to do every hour, and finds nothing here.
    await client.providerConnection.updateMany({
      where: { organizationId, kind: 'EMAIL' },
      data: { settings: {} },
    });
    await client.payment.update({
      where: { id: of.payment.bank },
      data: { createdAt: new Date() },
    });
    const longAgo = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
    await client.message.updateMany({ where: { organizationId }, data: { createdAt: longAgo } });
    await client.maintenanceEvent.updateMany({
      where: { organizationId },
      data: { createdAt: longAgo },
    });
    for (const who of everybody) {
      const { email } = await client.user.findUniqueOrThrow({ where: { id: of.user[who] } });
      const context = await browser.newContext({ baseURL });
      await signInTo(await context.newPage(), '/', email, PASSWORD);
      const storageState = await context.storageState();
      await context.close();
      signedIn.set(of.user[who], await playwright.request.newContext({ baseURL, storageState }));
    }
    return of;
  };
  ours = await landlord('Ashquill');
  theirs = await landlord('Bramblewick');
  signedOut = await playwright.request.newContext({ baseURL });
  // Some pages note down what is due by now. After this, they have.
  for (const who of everybody) await as(theirs, who).get('/');
  await as(theirs, 'manager').get('/payments');
  secrets = await secretsOf(client, theirs);
  for (const who of helpers) closed.set(who, await closedTo(client, theirs, HELPERS[who]));
  before = await sumsOf(client, [theirs.organizationId]);
});
test.afterAll(async () => {
  await Promise.all([...signedIn.values(), signedOut].map((one) => one?.dispose()));
  await client.$disconnect();
});

/** Where a page leads. It says so more than once: its scripts are told as well. */
const waysIn = (page: string) =>
  [...page.matchAll(/<(?:a|form)\b[^>]*?\s(?:href|action)="([^"]*)"/g)].map(([, way]) =>
    way.replaceAll('&amp;', '&'),
  );

/** What a page says to somebody, and what of theirs is in it other than what was asked for. */
async function look(name: string, { send }: Page, with_: APIRequestContext, of: Office) {
  const { office, taken } = watched(of);
  const { path: address = name, query = {} } = send?.(office) ?? {};
  const response = await with_.get(`${address}?${new URLSearchParams(query)}`, {
    maxRedirects: 0,
  });
  const text = [JSON.stringify(response.headers()), await response.text()].join('\n');
  // Those who share a home are asked for together.
  const sent = [...taken].flatMap((one) => at(of, one).split(','));
  return {
    status: response.status(),
    told: secretsIn(text, secrets, sent),
    taken: [...taken],
    sent,
    text,
  };
}

for (const [name, given] of Object.entries(pages)) {
  if ('nobodys' in given) continue;
  if ('everybodys' in given) {
    test(name, async () => {
      const { everybodys, shows } = given;
      const look = async (with_: APIRequestContext, listing: Office['listing']) => {
        const response = await with_.get(everybodys(listing));
        const told = secretsIn(await response.text(), secrets);
        return { status: response.status() < 500, told: told.sort() };
      };
      // Their name and their logo stand on it as well.
      const { word } = secrets;
      const published = [
        word,
        theirs.listing.logo,
        ...shows.map((one) => theirs.listing[one]),
      ].sort();
      const { landlord, home } = theirs.listing;
      for (const with_ of [
        signedOut,
        as(ours, 'manager'),
        as(ours, 'tenant'),
        as(theirs, 'tenant'),
      ]) {
        expect(await look(with_, theirs.listing)).toEqual({ status: true, told: published });
        // There is no such home at the address of another landlord.
        expect(await look(with_, { ...ours.listing, home })).toEqual({ status: true, told: [] });
        const { told } = await look(with_, { ...ours.listing, landlord });
        // Nothing but the address that was asked for.
        expect(told).toEqual(name.includes('[home]') ? [word] : published);
      }
    });
    continue;
  }
  for (const [n, page] of [given].flat().entries())
    test(`${name}${n ? ` ${n + 1}` : ''}`, async () => {
      const { path: address = name } = page.send?.(theirs) ?? {};
      const {
        works: named = ['manager'],
        by = helpers.filter((who) => mayOpen(asMember(who), address)),
      } = page;
      const works = named.includes('manager') ? [...named, ...by] : named;
      let taken: string[] = [];
      for (const who of everybody) {
        const seen = await look(name, page, as(theirs, who), theirs);
        taken = seen.taken;
        if (process.env.SHOW && works.includes(who))
          console.log(`${name} ${n + 1}, ${who}: ${seen.status}, ${seen.told.length} things`);
        expect(seen.status, `their own ${who}`).toBeLessThan(500);
        // The frame around every page has their name. What was asked for comes on top of it.
        if (works.includes(who))
          expect(seen.told.length, `their own ${who}`).toBeGreaterThan(taken.length ? 1 : 0);
        if (!isHelper(who)) continue;
        expect(
          secretsIn(seen.text, closed.get(who)!, seen.sent),
          `is not the work of their own ${who}`,
        ).toEqual([]);
        const ways = waysIn(seen.text).filter((way) => !leads(asMember(who), way));
        expect(ways, `leads their own ${who} to somebody else’s work`).toEqual([]);
        if (opensTo(address) && !works.includes(who))
          expect(seen.text, `their own ${who}`).toContain('/dashboard?notice=role');
      }

      const nothing = async (who: string, with_: APIRequestContext, of: Office) => {
        const { status, told } = await look(name, page, with_, of);
        expect({ status: status < 500, told }, `${who}: ${status}`).toEqual({
          status: true,
          told: [],
        });
      };
      await nothing('somebody who is not signed in', signedOut, theirs);
      for (const who of ['manager', 'tenant', 'owner', ...works.filter(isHelper)] as const)
        await nothing(`the ${who} of another landlord`, as(ours, who), theirs);
      for (const who of works)
        for (const some of mixes(taken))
          await nothing(
            `the ${who} of another landlord with ${some}`,
            as(ours, who),
            mixed(ours, theirs, some),
          );
    });
}

test('has looked at every page there is, and changed nothing by it', async () => {
  const files = readdirSync('src/app', { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === 'page.tsx')
    .map((entry) => path.relative('src/app', entry.parentPath).replace(/\([a-z]+\)\/?/g, ''))
    .map((address) => `/${address}`);
  expect(Object.keys(pages).sort()).toEqual(files.sort());

  const after = await sumsOf(client, [theirs.organizationId]);
  expect(Object.fromEntries(after)).toEqual(Object.fromEntries(before));
});
