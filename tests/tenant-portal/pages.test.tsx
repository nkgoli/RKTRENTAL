import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wordsOf } from '../support/line';

const loaders = vi.hoisted(() => ({
  home: vi.fn(),
  former: vi.fn(),
  lease: vi.fn(),
  agreements: vi.fn(),
  condition: vi.fn(),
  deposit: vi.fn(),
  rules: vi.fn(),
  news: vi.fn(),
  manager: vi.fn(),
}));
/** Where the tenant is, as their browser said. */
const place = vi.hoisted(() => ({ zone: undefined as string | undefined }));
vi.mock('@/lib/auth/access', () => ({
  requireTenantRole: async () => ({
    organizationId: 'org',
    role: 'TENANT',
    tenantId: 'own',
    name: 'Live Tenant',
    zone: place.zone,
  }),
}));
vi.mock('@/lib/condition/load', () => ({ conditionOf: loaders.condition }));
vi.mock('@/lib/deposits/load', () => ({ loadTenantDeposit: loaders.deposit }));
vi.mock('@/lib/db/client', () => ({ db: 'the database' }));
vi.mock('@/lib/rules/counts', () => ({ rulesOf: loaders.rules, ruleNews: loaders.news }));
vi.mock('@/lib/tenant-portal', async (original) => ({
  ...(await original<typeof import('@/lib/tenant-portal')>()),
  loadTenantHome: loaders.home,
  loadFormerHome: loaders.former,
  loadTenantLease: loaders.lease,
  managerContact: loaders.manager,
}));
vi.mock('@/components/lease-signing/LeaseAgreementList', () => ({
  leaseAgreements: loaders.agreements,
}));
vi.mock('@/app/(tenant)/home/actions', () => ({ answerOfferAction: vi.fn() }));
import Home from '@/app/(tenant)/home/page';
import Lease from '@/app/(tenant)/lease/page';
import { condition } from '../homes/sample';
import { company } from '../support/company';

const day = (date: string) => new Date(`${date}T00:00:00Z`);
const term = { start: day('2026-01-01'), end: day('2026-12-31'), monthly: null as Date | null };
const manager = {
  ...company('Live Manager', { email: 'manager@example.test' }),
  isCompany: false,
};
const rent = (left = 198_000) => ({
  chargeId: 'november',
  kind: 'RENT',
  label: 'November rent',
  dueDate: day('2026-11-01'),
  amountCents: 198_000,
  paidCents: 0,
  outstandingCents: 198_000,
  leftCents: left,
});
/** November was due on the 1st, and this is the 4th. */
const pay = () => ({
  leaseId: 'lease',
  graceDays: 5,
  over: false,
  alsoDueCents: 0,
  later: [] as { dueDate: Date; cents: number }[],
  autopay: {
    homes: [],
    next: [] as { who: string | null; cents: number; on: Date }[],
    covers: false,
    failed: false,
  },
  amountDue: {
    totalDueCents: 198_000,
    pendingCents: 0,
    dueDate: day('2026-11-01') as Date | null,
    lines: [rent()],
  },
  settled: { dueDate: day('2026-10-01'), way: false },
  next: { dueDate: day('2026-12-01'), amountCents: 198_000 },
  receipts: ['October', 'September', 'August'].map((month) => ({
    paymentId: month,
    label: `${month} rent`,
    amountCents: 198_000,
    status: 'SUCCEEDED',
    statusLabel: 'Paid',
    date: day('2026-10-01'),
    refunds: [],
  })),
});
const paid = () => ({
  ...pay(),
  amountDue: { totalDueCents: 0, pendingCents: 0, dueDate: null, lines: [] },
  settled: { dueDate: day('2026-11-01'), way: false },
});
const home = () => ({
  leaseId: 'lease',
  manager,
  term,
  monthlyFrom: null,
  rentCents: 198_000,
  next: null,
  notice: null,
  offer: null,
  pay: pay(),
  repairs: {
    open: [
      { id: 'sink', title: 'Kitchen sink', status: 'ASSIGNED', bookedFor: day('2026-11-06') },
      { id: 'fan', title: 'Bathroom fan', status: 'NEW', bookedFor: null },
    ],
    any: true,
    report: true,
  },
  files: [
    { id: 'pdf', name: 'Move-in inspection.pdf', mimeType: 'application/pdf' },
    { id: 'text', name: 'House rules.docx', mimeType: 'application/msword' },
  ],
});
const lease = () => ({
  leaseId: 'lease',
  tenantName: 'Live Tenant',
  manager,
  premises: 'Live House 7',
  term,
  status: 'ACTIVE',
  over: false,
  monthlyRentCents: 198_000,
  depositCents: 120_000,
  rentDueDay: 3,
  rentChanges: [] as unknown[],
  extras: [] as unknown[],
  lateFeeCents: 0,
  graceDays: 0,
  whenSigned: {},
  coTenants: [] as string[],
  occupants: [] as string[],
  notice: null as unknown,
  photos: [] as unknown[],
  documents: [
    {
      id: 'pdf',
      name: 'Signed live lease.pdf',
      mimeType: 'application/pdf',
      createdAt: term.start,
      sizeBytes: 1200,
      previewUrl: '/api/files/pdf/preview',
      downloadUrl: '/api/files/pdf/download',
    },
    {
      id: 'other',
      name: 'Other document.txt',
      mimeType: 'text/plain',
      createdAt: term.start,
      sizeBytes: 120,
      previewUrl: '/api/files/other/preview',
      downloadUrl: '/api/files/other/download',
    },
  ],
});
/** A lease of theirs as the signing pages know it. */
const agreement = (
  id: string,
  state: object | null,
  from = '2027-01-01',
  until = '2027-12-31',
) => ({
  lease: {
    id,
    unitId: 'unit',
    startDate: day(from),
    endDate: day(until),
    term: 'FIXED',
    unit: { id: 'unit', number: '7', isImplicit: false, property: { name: 'Live House' } },
  },
  state,
});
const READY = { label: 'Ready to sign', action: 'Review and sign', open: true, mine: true };
const SIGNED = { label: 'Signed', action: 'View' };

const seeHome = async (view?: unknown) => {
  if (view !== undefined) loaders.home.mockResolvedValue(view);
  return renderToStaticMarkup(await Home());
};
const seeLease = async (view?: unknown, id?: string) => {
  if (view !== undefined) loaders.lease.mockResolvedValue(view);
  return renderToStaticMarkup(await Lease({ searchParams: Promise.resolve({ lease: id }) }));
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date('2026-11-04T12:00:00Z'), toFake: ['Date'] });
  loaders.home.mockResolvedValue(home());
  loaders.former.mockResolvedValue(null);
  loaders.lease.mockResolvedValue(lease());
  loaders.agreements.mockResolvedValue([]);
  loaders.condition.mockResolvedValue([]);
  loaders.deposit.mockResolvedValue(null);
  loaders.rules.mockResolvedValue([]);
  loaders.news.mockResolvedValue([]);
  loaders.manager.mockResolvedValue(manager);
  place.zone = undefined;
});

describe('a tenant’s home', () => {
  it('begins with the rent, and has the lease, repairs, payments and files under it', async () => {
    const html = await seeHome();
    expect(wordsOf(html)).toBe(
      [
        'November is due$1,980 by November 6Pay November',
        'LeaseOpen$1,980 a monthEnds December 31',
        'RepairsAllKitchen sinkFri, Nov 6Bathroom fanReceived' + 'Report a repair',
        'PaymentsAllOctober rent$1,980September rent$1,980',
        'FilesAllReceiptsMove-in inspectionHouse rules',
      ].join(''),
    );
    expect(html).toContain('data-mark="soon"');
    for (const href of [
      '/pay',
      '/lease',
      '/repairs',
      '/repairs#request-sink',
      '/repairs/new',
      '/pay#receipts',
      '/lease#documents',
      '/api/files/pdf/preview',
      // A browser has nothing to show a document of this kind with.
      '/api/files/text/download',
    ])
      expect(html).toContain(`href="${href}"`);
  });

  it('turns red when the rent is late', async () => {
    vi.setSystemTime(new Date('2026-11-07T12:00:00Z'));
    const html = await seeHome();
    expect(html).toContain('data-mark="late"');
    expect(wordsOf(html)).toContain('November is late$1,980 was due November 1Pay November');
    // What another lease of theirs is owed is said as well.
    expect(wordsOf(await seeHome({ ...home(), pay: { ...pay(), alsoDueCents: 7_500 } }))).toContain(
      'Another $75 is due after this',
    );
    const later = [{ dueDate: day('2026-11-23'), cents: 198_000 }];
    expect(wordsOf(await seeHome({ ...home(), pay: { ...pay(), later } }))).toContain(
      '$1,980 was due November 1Another $1,980 is due November 23Pay November',
    );
  });

  it('says what autopay pays next, and asks for nothing', async () => {
    const seen = async (next: { who: string | null; cents: number; on: Date }[], more = {}) =>
      wordsOf(
        await seeHome({
          ...home(),
          pay: { ...paid(), ...more, autopay: { ...paid().autopay, next } },
        }),
      );
    const own = { who: null, cents: 198_000, on: day('2026-12-01') };
    expect(await seen([own])).toMatch(/^November is paidAutopay: \$1,980 on December 1Lease/);
    expect(await seen([{ ...own, on: day('2026-11-04') }])).toContain('Autopay: $1,980 today');
    // They share the rent, and one part of it is on its way.
    const parts = [
      { ...own, cents: 99_000 },
      { who: 'Casey', cents: 49_000, on: day('2026-11-28') },
    ];
    const amountDue = { ...paid().amountDue, pendingCents: 50_000 };
    expect(await seen(parts, { amountDue })).toMatch(
      /^November is paid\$500 is on its wayAutopay: \$990 on December 1Casey’s autopay: \$490 on November 28Lease/,
    );
    // While all of the last rent is on its way, that is all there is to know.
    const settled = { dueDate: day('2026-11-01'), way: true };
    expect(
      await seen([own], { settled, amountDue: { ...amountDue, pendingCents: 198_000 } }),
    ).toMatch(/^November is on its way\$1,980 from your bankLease/);
  });

  it('is quiet when everything is paid and nothing is broken', async () => {
    const html = await seeHome({
      ...home(),
      pay: { ...paid(), receipts: [] },
      repairs: { open: [], any: false, report: true },
      files: [],
    });
    expect(wordsOf(html)).toBe(
      [
        'November is paidNext: $1,980 on December 1',
        'LeaseOpen$1,980 a monthEnds December 31',
        'RepairsNone openReport a repair',
        'PaymentsNone yet',
        'FilesAllReceipts',
      ].join(''),
    );
    expect(html).toContain('data-mark="paid"');
    expect(html).not.toContain('href="/pay"');
    expect(html).not.toContain('href="/repairs"');
    // Repairs from before are still to be found.
    const before = await seeHome({ ...home(), repairs: { open: [], any: true, report: false } });
    expect(wordsOf(before)).toContain('RepairsAllNone openPayments');
    expect(before).toContain('href="/repairs"');
  });

  it('asks for the rest while a bank transfer clears, and for nothing when it is for all of it', async () => {
    const part = pay();
    Object.assign(part.amountDue, {
      totalDueCents: 98_000,
      pendingCents: 100_000,
      lines: [rent(98_000)],
    });
    expect(wordsOf(await seeHome({ ...home(), pay: part }))).toContain(
      'November is due$980 by November 6$1,000 is on its wayPay November',
    );
    const all = pay();
    Object.assign(all, { settled: { dueDate: day('2026-11-01'), way: true } });
    Object.assign(all.amountDue, {
      totalDueCents: 0,
      pendingCents: 198_000,
      dueDate: null,
      lines: [rent(0)],
    });
    const html = await seeHome({ ...home(), pay: all });
    expect(html).toContain('data-mark="way"');
    expect(wordsOf(html)).toContain('November is on its way$1,980 from your bankLease');
  });

  it.each([
    [
      'they gave notice',
      {
        notice: {
          kind: 'move-out',
          noticeGivenAt: day('2026-10-01'),
          moveOutDate: day('2026-11-30'),
        },
      },
      'Moving out November 30',
    ],
    ['it goes on by the month', { monthlyFrom: day('2026-07-01') }, 'Month to month'],
    ['it will', { monthlyFrom: day('2027-01-01') }, 'Month to month from January 1'],
    ['it hasn’t begun', { term: { ...term, start: day('2026-12-01') } }, 'Starts December 1'],
    [
      'another one follows',
      { next: { cents: 204_000, from: day('2027-01-01'), until: null } },
      'Ends December 31$2,040 a monthFrom January 1',
    ],
    [
      'something is taken off for a month',
      { next: { cents: 188_000, from: day('2026-12-01'), until: day('2026-12-31') } },
      'Ends December 31$1,880 a monthFrom December 1 until December 31',
    ],
  ])('says how the lease goes on when %s', async (_when, over, said) => {
    expect(wordsOf(await seeHome({ ...home(), ...over }))).toContain(
      `LeaseOpen$1,980 a month${said}Repairs`,
    );
  });

  it('lets them ask to stay when the lease is about to end', async () => {
    const ending = { ...home(), notice: { kind: 'renewal' } };
    expect(await seeHome(ending)).toContain('href="/messages?ask=renew">Ask to renew</a>');
    expect(await seeHome(home())).not.toContain('Ask to renew');
  });

  it('has the new lease they were offered in place of the one they have', async () => {
    const html = await seeHome({
      ...home(),
      offer: {
        id: 'offer',
        rentCents: 204_000,
        nowCents: 198_000,
        extras: [],
        from: '2027-01-01',
        until: '2027-12-31',
        otherwise: 'Your lease ends Dec 31, 2026.',
        answer: null,
        answered: null,
      },
    });
    expect(wordsOf(html)).toContain(
      'New leaseEnds December 31$2,040 a month from January 1See the offer',
    );
    expect(html).toContain('id="offer"');
    expect(html).not.toContain('href="/lease"');
  });

  it('puts a lease that waits for their name right under the rent', async () => {
    loaders.agreements.mockResolvedValue([
      agreement('new', READY),
      agreement('others', { ...READY, mine: false, label: 'Waiting for others', action: 'View' }),
      agreement('lease', SIGNED, '2026-01-01', '2026-12-31'),
    ]);
    const html = await seeHome();
    expect(wordsOf(html)).toContain(
      'Pay NovemberLease to signStarts January 1Live House 7Review and signLeaseOpen',
    );
    expect(html).toContain('href="/sign/leases/new"');
    // What the others have to do is on the lease page.
    expect(html).not.toContain('/sign/leases/others');
    expect(wordsOf(html)).toContain('FilesAllSigned leaseReceipts');
    expect(html).toContain('href="/sign/leases/lease"');
    // Somebody new has nothing else yet.
    expect(wordsOf(await seeHome(null))).toBe(
      'Lease to signStarts January 1Live House 7Review and sign',
    );
  });

  it('asks for photos around a move, for as long as there is something to do', async () => {
    const seen = async (...lines: ReturnType<typeof condition>[]) => {
      loaders.condition.mockResolvedValue(lines);
      const html = await seeHome();
      // It stands right under the rent.
      return [wordsOf(html).split('Pay November')[1].split('LeaseOpen')[0], html] as const;
    };
    const [words, html] = await seen(condition('MOVE_IN', null));
    expect(words).toBe('Move-in conditionNot startedAdd photos');
    expect(html).toContain('href="/condition?lease=lease-1&amp;at=move-in"');
    expect(loaders.condition).toHaveBeenCalledWith(
      { organizationId: 'org', side: 'TENANT', id: 'own', name: 'Live Tenant' },
      'lease',
      { now: new Date() },
    );
    const by = '2026-11-03';
    expect((await seen(condition('MOVE_IN')))[0]).toBe(
      'Move-in condition12 photos, 3 notesAdd photos',
    );
    // Long after the move, but somebody waits for them.
    const later = { due: false };
    expect((await seen(condition('MOVE_IN', { LANDLORD: by }, later)))[0]).toBe(
      'Move-in conditionWaiting for youReview',
    );
    expect((await seen(condition('MOVE_OUT', { TENANT: by })))[0]).toBe(
      'Move-out conditionOpenWaiting for your landlord',
    );
    for (const nothing of [
      condition('MOVE_IN', {}, later),
      condition('MOVE_IN', { TENANT: by }, later),
      condition('MOVE_IN', { TENANT: by, LANDLORD: by }),
    ])
      expect((await seen(nothing))[0]).toBe('');
  });

  it('shows somebody who moved out what is left to pay and their papers, not the home', async () => {
    const owing = {
      ...pay(),
      over: true,
      amountDue: {
        totalDueCents: 64_200,
        pendingCents: 0,
        dueDate: day('2026-09-01'),
        lines: [
          {
            ...rent(64_200),
            kind: 'OTHER',
            label: 'Cleaning',
            dueDate: day('2026-09-01'),
            outstandingCents: 64_200,
          },
        ],
      },
    };
    const left = {
      leaseId: 'left',
      term: { ...term, end: day('2026-08-31') },
      pay: owing as unknown,
      files: [],
    };
    loaders.former.mockResolvedValue(left);
    const html = await seeHome(null);
    expect(wordsOf(html)).toBe(
      [
        '$642 left to payCleaningPay $642',
        'LeaseOpenEnded August 31',
        'PaymentsAllOctober rent$1,980September rent$1,980',
        'FilesAllReceipts',
      ].join(''),
    );
    expect(html).toContain('href="/lease?lease=left"');
    expect(html).toContain('href="/lease?lease=left#documents"');
    left.pay = { ...paid(), over: true };
    expect(wordsOf(await seeHome(null))).toContain('All paidLease');
    loaders.condition.mockResolvedValue([condition('MOVE_OUT', { LANDLORD: '2026-09-02' })]);
    expect(wordsOf(await seeHome(null))).toContain(
      'All paidMove-out conditionWaiting for youReviewLease',
    );
    expect(loaders.condition.mock.lastCall![1]).toBe('left');
  });

  it('asks where the deposit should go once the end is near, and says what became of it', async () => {
    type Known = { address?: string; back?: number; short?: number; day?: string };
    const seen = async (deposit: Known | null) => {
      const { back = 0, short = 0, day: sentOn = null } = deposit ?? {};
      const on = new Date(day('2026-11-02')).toISOString();
      loaders.deposit.mockResolvedValue(
        deposit && {
          leaseId: 'lease-1',
          home: 'Live House 7',
          sent:
            'back' in deposit
              ? { on, day: sentOn, statement: { back, short }, files: {}, letter: 'x' }
              : null,
          address: deposit.address ?? null,
        },
      );
      const html = await seeHome();
      return [wordsOf(html).split('Pay November')[1].split('LeaseOpen')[0], html] as const;
    };
    expect((await seen(null))[0]).toBe('');
    const [words, html] = await seen({});
    expect(words).toBe('DepositAdd your new address');
    expect(html).toContain('href="/deposit?lease=lease-1"');
    expect(loaders.deposit).toHaveBeenLastCalledWith(
      { organizationId: 'org', side: 'TENANT', id: 'own', name: 'Live Tenant' },
      'lease',
      { now: new Date() },
    );
    expect((await seen({ address: '88 Rainey St\nAustin, TX 78701' }))[0]).toBe(
      'DepositOpenGoes to 88 Rainey St, Austin, TX 78701',
    );
    expect((await seen({ back: 76_250 }))[0]).toBe('DepositOpen$762.50 returnedNovember 2');
    expect((await seen({ back: 0, short: 15_000 }))[0]).toBe(
      'DepositOpen$150 still owedNovember 2',
    );
    expect((await seen({ back: 0 }))[0]).toBe('DepositOpenSettledNovember 2');
    // It went out before it was written down.
    expect((await seen({ back: 0, day: '2026-10-20' }))[0]).toBe('DepositOpenSettledOctober 20');
  });
});

describe('house rules', () => {
  const news = (id: string, title: string, startsOn: string, changed = false) => ({
    ...{ id, title, startsOn, changed },
  });
  const quiet = news('quiet', 'Quiet hours', '2026-12-01');
  const trash = news('trash', 'Trash', '2026-10-01', true);

  it('are on Home while they are new, and lead to what they say', async () => {
    const seen = async (...rules: object[]) => {
      loaders.news.mockResolvedValue(rules);
      return seeHome();
    };
    const html = await seen(quiet);
    expect(wordsOf(html)).toContain('Pay NovemberNew house ruleQuiet hoursFrom Dec 1LeaseOpen');
    expect(html).toContain('href="/lease#rule-quiet"');
    expect(loaders.news).toHaveBeenLastCalledWith(
      ...['the database', 'org', 'lease', 'own', new Date()],
    );
    const parking = news('parking', 'Parking', '2026-11-20');
    expect(wordsOf(await seen(quiet, parking))).toContain('New house rulesQuiet hours');
    expect(wordsOf(await seen(trash))).toContain('House rule changedTrashSince Oct 1');
    expect(wordsOf(await seen(trash, { ...quiet, changed: true }))).toContain(
      'House rules changedTrash',
    );
    expect(wordsOf(await seen(quiet, trash))).toContain('House rulesQuiet hours');
    expect(wordsOf(await seen())).not.toContain('ouse rules changed');
  });

  it('are not for somebody who has moved out', async () => {
    loaders.home.mockResolvedValue(null);
    loaders.former.mockResolvedValue(home());
    loaders.news.mockResolvedValue([quiet]);
    expect(wordsOf(await seeHome())).not.toContain('New house rule');
    expect(loaders.news).not.toHaveBeenCalled();
  });

  it('are read on their lease', async () => {
    expect(wordsOf(await seeLease())).not.toContain('House rules');
    const text = 'No loud music.\nAsk before a party.';
    const file = (id: string, name: string, mimeType: string) => ({
      ...{ id, name, mimeType, sizeBytes: 9 },
    });
    const files = [
      file('map', 'Map.pdf', 'application/pdf'),
      file('list', 'List.docx', 'application/msword'),
    ];
    loaders.rules.mockResolvedValue([{ ...quiet, text, files }]);
    const html = await seeLease();
    expect(wordsOf(html)).toContain(
      `manager@example.testHouse rulesQuiet hoursFrom Dec 1${text}Map.pdfList.docxFiles`,
    );
    expect(html).toContain('id="rule-quiet"');
    expect(html).toContain('href="/api/files/map/preview"');
    expect(html).toContain('href="/api/files/list/download"');
    expect(loaders.rules).toHaveBeenLastCalledWith(...['the database', 'org', 'lease', new Date()]);
  });
});

it('says the day it is where the tenant reads', async () => {
  // Eight in the evening of November 4 in Chicago.
  vi.setSystemTime('2026-11-05T02:00:00Z');
  const evening = new Date('2026-11-05T01:00:00Z');
  const rule = { id: 'quiet', title: 'Quiet hours', startsOn: '2026-11-05', changed: false };
  loaders.news.mockResolvedValue([rule]);
  loaders.rules.mockResolvedValue([{ ...rule, text: '', files: [] }]);
  loaders.deposit.mockResolvedValue({
    ...{ leaseId: 'lease', home: '', address: null },
    sent: { on: evening.toISOString(), day: null, statement: { back: 0, short: 0 }, files: {} },
  });
  const [file] = lease().documents;
  // It turns late after November 5.
  loaders.home.mockResolvedValue({ ...home(), pay: { ...pay(), graceDays: 4 } });
  const seen = async (zone?: string) => {
    place.zone = zone;
    const home = wordsOf(await seeHome());
    const own = wordsOf(
      await seeLease({ ...lease(), documents: [{ ...file, createdAt: evening }] }),
    );
    return {
      home: [/Quiet hours\w+ Nov 5/, /SettledNovember \d/, /1,980 (today|by November 5)/].map(
        (what) => what.exec(home)?.[0],
      ),
      lease: [/Quiet hours\w+ Nov 5/, /SettledNovember \d/, /lease\.pdfNov \d, 2026/].map(
        (what) => what.exec(own)?.[0],
      ),
      person: loaders.deposit.mock.lastCall![0],
    };
  };
  expect(await seen('America/Chicago')).toEqual({
    home: ['Quiet hoursFrom Nov 5', 'SettledNovember 4', '1,980 by November 5'],
    lease: ['Quiet hoursFrom Nov 5', 'SettledNovember 4', 'lease.pdfNov 4, 2026'],
    person: expect.objectContaining({ zone: 'America/Chicago' }),
  });
  expect(await seen()).toMatchObject({
    home: ['Quiet hoursSince Nov 5', 'SettledNovember 5', '1,980 today'],
    lease: ['Quiet hoursSince Nov 5', 'SettledNovember 5', 'lease.pdfNov 5, 2026'],
  });
});

describe('a tenant’s lease', () => {
  it('has the terms and the files, each opened in the way it can be', async () => {
    const html = await seeLease();
    expect(wordsOf(html)).toBe(
      [
        'Live House 7',
        'Rent$1,980 a monthDue on the 3rd',
        'TermJan 1, 2026 – Dec 31, 2026',
        'Deposit$1,200',
        'Managed byLive Managermanager@example.test',
        'Files',
        'Signed live lease.pdfJan 1, 2026 · 1 KB',
        'Other document.txtJan 1, 2026 · 120 B',
      ].join(''),
    );
    expect(html).toContain('id="documents"');
    expect(html).toContain(
      'href="/api/files/pdf/preview" target="_blank" rel="noreferrer" aria-label="Preview Signed live lease.pdf (opens in a new tab)"',
    );
    expect(html).not.toContain('href="/api/files/other/preview"');
    expect(html).toContain(
      'href="/api/files/other/download" aria-label="Download Other document.txt"',
    );
    expect(html).not.toContain('id="photos"');
  });

  it('leads to how the home was as they moved in and out', async () => {
    const by = '2026-11-03';
    loaders.condition.mockResolvedValue([
      condition('MOVE_IN', { TENANT: by, LANDLORD: by }, { due: false }),
      condition('MOVE_OUT', null),
    ]);
    const html = await seeLease();
    expect(wordsOf(html)).toContain('ConditionMove-inConfirmedMove-outNot startedFiles');
    expect(html).toContain('href="/condition?lease=lease-1&amp;at=move-in"');
    expect(html).toContain('href="/condition?lease=lease-1&amp;at=move-out"');
  });

  it('leads to the deposit in the same way', async () => {
    expect(wordsOf(await seeLease())).not.toContain('Add your new address');
    loaders.deposit.mockResolvedValue({ leaseId: 'lease-1', home: '', sent: null, address: null });
    const html = await seeLease();
    expect(wordsOf(html)).toContain('DepositAdd your new addressFiles');
    expect(html).toContain('href="/deposit?lease=lease-1"');
    expect(loaders.deposit.mock.lastCall![1]).toBe('lease');
  });

  it('says how to reach the company, on Home and on the lease', async () => {
    expect(wordsOf(await seeHome())).not.toContain('Live Manager');
    const homes = {
      ...company('Mills Homes LLC', {
        address: '2100 Barton Springs Road,\nSuite 14\nAustin, TX 78704',
        phone: '(512) 555-0188',
        email: 'office@millshomes.example',
        logo: { href: '/logo/one.png?v=1', width: 600, height: 300 },
      }),
      isCompany: true,
    };
    const says = [
      'Mills Homes LLC2100 Barton Springs Road, Suite 14, Austin, TX 78704',
      '(512) 555-0188office@millshomes.example',
    ].join('');
    loaders.home.mockResolvedValue({ ...home(), manager: homes });
    const html = await seeHome();
    expect(wordsOf(html).endsWith(says)).toBe(true);
    expect(html).toContain('href="tel:5125550188"');
    expect(html).toContain('href="mailto:office@millshomes.example"');
    // The name stands beside it already.
    expect(html).toContain('<img src="/logo/one.png?v=1" alt="" width="64" height="32"/>');
    // Somebody who has moved out can still reach them.
    loaders.former.mockResolvedValue({ ...home(), manager: undefined, pay: paid() });
    loaders.manager.mockResolvedValue(homes);
    expect(wordsOf(await seeHome(null)).endsWith(says)).toBe(true);
    expect(loaders.manager).toHaveBeenLastCalledWith('org');

    const managed = wordsOf(await seeLease({ ...lease(), manager: homes }));
    expect(managed).toContain(
      'Managed byMills Homes LLC2100 Barton Springs Road,Suite 14Austin, TX 78704' +
        '(512) 555-0188office@millshomes.example',
    );
  });

  it('has who lives there, a notice, a number to call and photos when there are any', async () => {
    const html = await seeLease({
      ...lease(),
      documents: [],
      coTenants: ['Second Tenant'],
      occupants: ['Live Tenant', 'second tenant', 'Small Child'],
      manager: { ...manager, phone: '(512) 555-0100' },
      notice: {
        kind: 'move-out',
        noticeGivenAt: day('2026-10-05'),
        moveOutDate: day('2026-11-30'),
      },
      photos: [{ id: 'photo', url: '/lease/photos/photo', caption: 'Live room', name: 'room.png' }],
    });
    const text = wordsOf(html);
    for (const said of [
      'OccupantsLive Tenant, Second Tenant, Small Child',
      'Notice givenOct 5, 2026',
      'Moving outNov 30, 2026',
      'FilesNone yet',
      'Photos',
    ])
      expect(text).toContain(said);
    expect(html).toContain('href="tel:5125550100"');
    expect(html).toContain('aria-label="View Live room"');
    expect(html).toContain('src="/lease/photos/photo"');
  });

  it.each([
    ['has ended', { over: true, status: 'ENDED' }, 'Ended'],
    ['was called off', { over: true, status: 'TERMINATED' }, 'Terminated'],
    ['is being written', { status: 'DRAFT' }, 'Draft'],
    ['comes next', { term: { ...term, start: day('2027-01-01') } }, 'Starts Jan 1, 2027'],
    ['ran out', { term: { ...term, end: day('2026-10-31') } }, 'Ended'],
    ['runs', {}, ''],
    [
      'goes on by the month',
      { term: { ...term, end: day('2026-06-30'), monthly: day('2026-07-01') } },
      '',
    ],
  ])('says so when it %s', async (_how, over, said) => {
    expect(wordsOf(await seeLease({ ...lease(), ...over }))).toMatch(
      new RegExp(`^Live House 7${said}Rent`),
    );
  });

  it('says since when it goes on by the month', async () => {
    const monthly = (from: string) =>
      seeLease({ ...lease(), term: { ...term, monthly: day(from) } }).then(wordsOf);
    expect(await monthly('2026-07-01')).toContain('TermMonth to monthSince Jul 1, 2026');
    expect(await monthly('2027-01-01')).toContain('TermMonth to monthFrom Jan 1, 2027');
  });

  it('says what changes about the rent, and when it is late', async () => {
    const change = (from: string, rentCents: number | null, dueDay: number | null) => ({
      ...{ from: day(from), rentCents, dueDay },
    });
    const view = {
      ...lease(),
      rentChanges: [change('2026-12-03', 205_000, null), change('2027-02-03', null, 5)],
      ...{ lateFeeCents: 7_500, graceDays: 5 },
    };
    expect(wordsOf(await seeLease(view))).toContain(
      [
        'Rent$1,980 a monthDue on the 3rd',
        ...['From Dec 3, 2026: $2,050', 'From Feb 3, 2027: due on the 5th'],
        'TermJan 1, 2026 – Dec 31, 2026',
        'Late fee$75After 5 days',
        'Deposit$1,200',
      ].join(''),
    );
    const at = (graceDays: number) => seeLease({ ...view, graceDays }).then(wordsOf);
    expect(await at(1)).toContain('Late fee$75After 1 day');
    expect(await at(0)).toContain('Late fee$75After the due day');
  });

  it('has what is charged with the rent, and until when', async () => {
    const extra = (name: string, cents: number, over = {}) => ({
      ...{ id: name, name, cents, from: null, until: null, was: '', halfway: true },
      ...{ state: 'now', starts: null, ends: null, ...over },
    });
    const view = {
      ...lease(),
      extras: [
        extra('Parking', 5_000),
        extra('Move-in special', -10_000, { ends: '2026-12-31' }),
        extra('Storage', 2_500, { state: 'coming', starts: '2027-01-01' }),
      ],
    };
    const rent = 'Rent$1,980 a monthDue on the 3rd';
    const now = 'Monthly chargesParking $50Move-in special −$100Until Dec 31, 2026';
    const text = `${rent}${now}Storage $25From Jan 1, 2027`;
    expect(wordsOf(await seeLease(view))).toContain(`${text}Term`);
    // What they signed is said under all of it.
    const whenSigned = { extras: 'When signed: Parking $40' };
    expect(wordsOf(await seeLease({ ...view, whenSigned }))).toContain(
      `${text}${whenSigned.extras}Term`,
    );
    expect(wordsOf(await seeLease({ ...lease(), whenSigned }))).toContain(
      `${rent}Monthly chargesNone${whenSigned.extras}Term`,
    );
    expect(wordsOf(await seeLease(lease()))).toContain(`${rent}Term`);
  });

  it('says what they signed where that was another thing', async () => {
    const whenSigned = {
      home: 'When signed: Live House 2',
      term: 'When signed: Jan 1, 2026 – Jun 30, 2026',
      rent: 'When signed: $1,900',
      lateFee: 'When signed: $50 after 5 days',
      deposit: 'When signed: $1,000',
      occupants: 'When signed: Small Child',
      people: 'When signed: Live Tenant, Small Child',
    };
    expect(wordsOf(await seeLease({ ...lease(), whenSigned }))).toContain(
      [
        `HomeLive House 7${whenSigned.home}`,
        `Rent$1,980 a monthDue on the 3rd${whenSigned.rent}`,
        `TermJan 1, 2026 – Dec 31, 2026${whenSigned.term}`,
        // Nothing is asked for late rent by now, and nobody else lives there.
        `Late feeNone${whenSigned.lateFee}`,
        `Deposit$1,200${whenSigned.deposit}`,
        `OccupantsLive Tenant${whenSigned.people}`,
      ].join(''),
    );
  });

  it('puts what is out for signing first, and the other leases last', async () => {
    loaders.agreements.mockResolvedValue([
      agreement('new', { ...READY, mine: false, label: 'Waiting for others', action: 'View' }),
      agreement('lease', SIGNED, '2026-01-01', '2026-12-31'),
      agreement('before', { label: 'Ended', action: 'View' }, '2025-01-01', '2025-12-31'),
    ]);
    const html = await seeLease();
    const text = wordsOf(html);
    expect(text).toMatch(/^New leaseWaiting for othersLive House 7View the leaseLive House 7Rent/);
    expect(text).toContain('manager@example.testView signed leaseFiles');
    expect(text).toMatch(/Other leasesLive House 7Jan 1, 2025 – Dec 31, 2025Ended$/);
    for (const href of ['/sign/leases/new', '/sign/leases/lease', '/lease?lease=before'])
      expect(html).toContain(`href="${href}"`);
    // The one that the address asks for is what the page is about.
    await seeLease(undefined, 'before');
    expect(loaders.lease).toHaveBeenLastCalledWith(expect.anything(), { leaseId: 'before' });
  });
});

it('offers to look again where there is no lease', async () => {
  for (const [html, route] of [
    [await seeHome(null), '/home'],
    [await seeLease(null), '/lease'],
  ]) {
    expect(wordsOf(html)).toBe('No active lease yetCheck again');
    expect(html).toContain(`href="${route}"`);
  }
});
