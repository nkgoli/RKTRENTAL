import './mocks';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { begin, db, end, happens, keepFiles, ORIGIN } from './frame';
import { completeLandlord, type Office } from './landlord';
import { secretsIn, secretsOf } from './secrets';
import { form, params } from './suite';

/**
 * What everybody can do without signing in: see the homes that are offered, ask about them and get
 * a link to apply. All of it is about one landlord, and says no more than that landlord published.
 */
const actions = () => import('@/app/rent/actions');
const photos = () => import('@/app/rent/[landlord]/[home]/photos/[file]/route');

vi.stubEnv('ROCKETRENTAL_APP_URL', ORIGIN);
const now = new Date(`${new Date().toISOString().slice(0, 10)}T18:00:00.000Z`);
const NOTHING = { name: '', email: '', phone: '', text: '', attempt: 0 };
let ours: Office;
let theirs: Office;

/** Somebody asks at one landlord's address for one landlord's home. */
let times = 0;
const typed = () =>
  form({ name: 'Nora New', email: `nora${++times}@rent.example`, text: 'Is it quiet?' });
const ask = (at: Office, about: Office) => async () =>
  (await actions()).askAction(at.listing.landlord, about.listing.home, NOTHING, typed());
const apply = (at: Office, about: Office) => async () =>
  (await actions()).applyAction(at.listing.landlord, about.listing.home, NOTHING, typed());
const photo = (at: Office, about: Office, whose: Office) => async () =>
  (await photos()).GET(
    new Request(`${ORIGIN}/`),
    params({
      ...{ landlord: at.listing.landlord, home: about.listing.home },
      file: `${whose.listing.photo}-large.jpg`,
    }),
  );
const page = (of: Office) => async () => {
  const { default: Page } = await import('@/app/rent/[landlord]/[home]/page');
  const { landlord, home } = of.listing;
  return renderToStaticMarkup(await Page(params({ landlord, home })));
};
const list = (of: Office) => async () => {
  const { default: Page } = await import('@/app/rent/[landlord]/page');
  return renderToStaticMarkup(await Page(params({ landlord: of.listing.landlord })));
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('homes that are offered', () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now });
    await begin();
    ours = await completeLandlord(db, 'Ashquill', now);
    theirs = await completeLandlord(db, 'Bramblewick', now);
    await keepFiles();
  }, 120_000);
  afterAll(end);
  /** Nobody who is signed in, and people of either landlord. */
  const people = () => [
    null,
    ...[ours.user.manager, ours.user.tenant, theirs.user.manager, theirs.user.tenant],
  ];

  it.each([
    { what: 'a question', send: ask, tables: ['EmailDelivery', 'ListingQuestion'] },
    {
      what: 'a wish to apply',
      send: apply,
      tables: ['ApplicationInvitation', 'ApplicationInvitationAttempt'],
    },
  ])('$what stays with the landlord it is for', async ({ send, tables }) => {
    // Every one of these is a few minutes after the last: there is a limit.
    let minutes = 0;
    const later = () => vi.setSystemTime(now.getTime() + (minutes += 20) * 60_000);
    for (const as of people()) {
      later();
      const for_ = await happens(send(theirs, theirs), theirs, ours, { as });
      expect(for_.answer).toContain('"sent":true');
      expect(for_).toMatchObject({ changedThere: [], learned: [] });
      expect(for_.changed.sort()).toEqual(tables);
      // Whoever sent it hears nothing that isn't on the page.
      later();
      const told = await happens(send(theirs, theirs), ours, theirs, { as });
      expect(told).toMatchObject({ changed: [], learned: [] });
      // At another landlord's address there is no such home.
      for (const [at, about] of [
        [ours, theirs],
        [theirs, ours],
      ]) {
        later();
        const mixed = await happens(send(at, about), ours, theirs, { as });
        expect(mixed.answer).toContain('This home is no longer available.');
        expect(mixed).toMatchObject({ changed: [], changedThere: [], learned: [] });
      }
    }
    vi.setSystemTime(now);
  });

  it('show their photos at their own address only, without what the camera wrote down', async () => {
    const own = await happens(photo(theirs, theirs, theirs), ours, theirs);
    expect(own.answer).toMatch(/^200\n/);
    expect(own).toMatchObject({ changed: [], changedThere: [], learned: [] });
    for (const [at, about, whose] of [
      [ours, ours, theirs],
      [ours, theirs, theirs],
      [theirs, ours, theirs],
      [theirs, theirs, ours],
    ])
      expect((await happens(photo(at, about, whose), ours, theirs)).answer).toMatch(/^404\n/);
  });

  it('say on their page what was published, and nothing else', async () => {
    const { listing } = theirs;
    const everything = await secretsOf(db, theirs);
    const published = [everything.word, listing.logo, listing.photo, listing.rent];
    const { answer } = await happens(page(theirs), theirs, ours);
    expect(secretsIn(answer, everything).sort()).toEqual(
      [...published, listing.deposit, listing.fee].sort(),
    );
    expect(secretsIn(answer, await secretsOf(db, ours))).toEqual([]);
    const all = (await happens(list(theirs), theirs, ours)).answer;
    expect(secretsIn(all, everything).sort()).toEqual([...published].sort());
    expect(secretsIn(all, await secretsOf(db, ours))).toEqual([]);
    // Where the company is and how to reach it is for those who rent from it.
    const { address, phone, email } = await db.organization.findUniqueOrThrow({
      where: { id: theirs.organizationId },
    });
    const [, street] = address!.split('\n');
    for (const own of [street, phone!, email!]) expect(answer + all).not.toContain(own);
  });
});
