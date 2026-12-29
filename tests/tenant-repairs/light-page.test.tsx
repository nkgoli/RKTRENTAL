import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wordsOf } from '../support/line';
const mocks = vi.hoisted(() => ({
  ...{ load: vi.fn(), can: vi.fn(), manager: vi.fn() },
  zone: undefined as string | undefined,
}));
vi.mock('@/lib/auth/access', () => ({
  requireTenantRole: async () => ({
    ...{ tenantId: 'own', subjectId: 'self', organizationId: 'org' },
    zone: mocks.zone,
  }),
}));
vi.mock('@/app/(tenant)/repairs/data', () => ({
  loadTenantRepairs: mocks.load,
  canReport: mocks.can,
}));
vi.mock('@/lib/tenant-portal', async (original) => ({
  ...(await original<typeof import('@/lib/tenant-portal')>()),
  managerContact: mocks.manager,
}));
import Page from '@/app/(tenant)/repairs/page';
import Report from '@/app/(tenant)/repairs/new/page';

const repair = (id: string, tenantId: string, status: string) => ({
  id,
  tenantId,
  status,
  title: `Repair ${id}`,
  description:
    'Category: Water\nWhere: Kitchen\nEntry permission: Vendor may enter with manager key\n\nLeaking tap',
  createdAt: new Date('2026-10-08'),
  bookedFor: null as Date | null,
  completedAt: null as Date | null,
  vendorName: 'Live vendor',
  photos: [
    { id: 'p1', document: { id: 'own-photo', name: 'tap.jpg', leaseId: 'own-lease' } },
    { id: 'p2', document: { id: 'unit-photo', name: 'unit.jpg', leaseId: null } },
    { id: 'p3', document: { id: 'forbidden-photo', name: 'private.jpg', leaseId: 'other-lease' } },
  ],
  events: [
    {
      id: 'event',
      kind: 'COMMENT',
      actorId: 'self',
      body: 'I will be home',
      toStatus: null as string | null,
      createdAt: new Date('2026-10-09'),
    },
  ],
});
const see = async (notice?: string) =>
  renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ notice }) }));
const form = async (notice?: string) =>
  renderToStaticMarkup(await Report({ searchParams: Promise.resolve({ notice }) }));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-02T12:00:00Z'), toFake: ['Date'] });
  mocks.can.mockResolvedValue(true);
  mocks.manager.mockResolvedValue({ name: 'Jordan Mills', email: 'jordan@example.test' });
  mocks.load.mockResolvedValue({
    canReport: true,
    leaseIds: ['own-lease'],
    repairs: [repair('one', 'own', 'IN_PROGRESS'), repair('two', 'other', 'CANCELLED')],
  });
});

describe('a tenant’s repairs', () => {
  it('has everything about each, and only what this tenant may see', async () => {
    const html = await see();
    const text = wordsOf(html);
    for (const said of [
      'Repair oneIn progress',
      'Water · Kitchen · Reported October 8 · Live vendor',
      'Leaking tap',
      'You: I will be homeOct 9',
      'DoneRepair twoCancelled',
    ])
      expect(text).toContain(said);
    for (const part of [
      'href="/repairs/new"',
      'id="request-one"',
      'aria-label="View Repair one, photo 1"',
      '/api/files/own-photo/preview',
      '/lease/photos/unit-photo',
      'action="/repairs/comment"',
      'aria-label="Add a comment to Repair one"',
    ])
      expect(html).toContain(part);
    expect(html).not.toContain('forbidden-photo');
    // Somebody else who lived here reported it.
    expect(html).not.toContain('Add a comment to Repair two');
    expect(text).not.toContain('None open');
  });

  it('says where each one stands: booked, moved on, done', async () => {
    const booked = {
      ...repair('one', 'own', 'ASSIGNED'),
      bookedFor: new Date('2026-11-04'),
      photos: [],
      // The words that make its name aren't said twice.
      description: 'Repair one',
      events: [
        {
          id: 'moved',
          kind: 'STATUS_CHANGED',
          actorId: 'manager',
          body: null as unknown as string,
          toStatus: 'ASSIGNED',
          createdAt: new Date('2026-10-20'),
        },
        {
          id: 'told',
          kind: 'COMMENT',
          actorId: 'manager',
          body: 'They come after 5',
          toStatus: null,
          createdAt: new Date('2026-10-21'),
        },
      ],
    };
    const done = {
      ...repair('two', 'own', 'DONE'),
      completedAt: new Date('2026-09-30'),
      photos: [],
      events: [],
    };
    mocks.load.mockResolvedValue({
      canReport: true,
      leaseIds: ['own-lease'],
      repairs: [booked, done],
    });
    const html = await see();
    const text = wordsOf(html);
    expect(text).toContain('Repair oneWed, Nov 4');
    expect(text).toContain('ScheduledOct 20');
    expect(text).toContain('Manager: They come after 5Oct 21');
    expect(text.match(/Repair one/g)).toHaveLength(1);
    expect(text).toContain('Repair twoSeptember 30');
    expect(html).toContain('<details id="request-two"');
    // A finished one can be answered as well, when it isn't right after all.
    expect(html).toContain('Add a comment to Repair two');
  });

  it('says the day it was where the tenant reads', async () => {
    // Eight in the evening in Chicago.
    const late = (day: string) => new Date(`${day}T01:00:00Z`);
    const [one] = repair('one', 'own', 'IN_PROGRESS').events;
    const open = {
      ...repair('one', 'own', 'IN_PROGRESS'),
      createdAt: late('2026-10-09'),
      events: [{ ...one, createdAt: late('2026-10-10') }],
    };
    const done = {
      ...repair('two', 'own', 'DONE'),
      ...{ completedAt: late('2026-10-15'), events: [] },
    };
    mocks.load.mockResolvedValue({ canReport: true, leaseIds: [], repairs: [open, done] });
    const seen = async (zone?: string) => {
      mocks.zone = zone;
      const text = wordsOf(await see());
      mocks.zone = undefined;
      return [/I will be homeOct \d+/, /Repair twoOctober \d+/].map((day) => day.exec(text)?.[0]);
    };
    expect(await seen('America/Chicago')).toEqual(['I will be homeOct 9', 'Repair twoOctober 14']);
    expect(await seen()).toEqual(['I will be homeOct 10', 'Repair twoOctober 15']);
    // On New Year's Eve it is still this year there.
    vi.setSystemTime('2027-01-01T02:00:00Z');
    open.events[0].createdAt = new Date('2026-12-31T20:00:00Z');
    mocks.zone = 'America/Chicago';
    expect(wordsOf(await see())).toMatch(/I will be homeDec 31(?!, 2026)/);
    mocks.zone = undefined;
    expect(wordsOf(await see())).toContain('I will be homeDec 31, 2026');
  });

  it('keeps the history of somebody whose lease does not run', async () => {
    mocks.load.mockResolvedValue({
      canReport: false,
      leaseIds: ['own-lease'],
      repairs: [repair('one', 'own', 'IN_PROGRESS')],
    });
    const html = await see();
    expect(wordsOf(html)).toContain('You can report repairs while your lease runs. See your lease');
    expect(html).toContain('href="/lease"');
    expect(html).toContain('id="request-one"');
    expect(html).not.toContain('href="/repairs/new"');
  });

  it('is short when there is nothing', async () => {
    mocks.load.mockResolvedValue({ canReport: true, leaseIds: ['own-lease'], repairs: [] });
    const text = wordsOf(await see());
    expect(text).toBe('Report a repairNone open');
    mocks.load.mockResolvedValue(null);
    const none = await see();
    expect(wordsOf(none)).toBe('You can report repairs while your lease runsSee your lease');
    expect(none).toContain('href="/lease"');
  });

  it.each([
    ['submitted', 'status'],
    ['commented', 'status'],
    ['photo-failed', 'status'],
    ['comment-failed', 'alert'],
  ])('says what became of it: %s', async (notice, role) => {
    expect(await see(notice)).toContain(`role="${role}"`);
  });

  it('says nothing for a notice it does not know', async () => {
    expect(await see('something')).toBe(await see());
  });
});

describe('the page with the form', () => {
  it('is only for somebody who lives there now', async () => {
    expect(await form()).toContain('action="/repairs/submit"');
    mocks.can.mockResolvedValue(false);
    const html = await form('no-lease');
    expect(wordsOf(html)).toBe('You can report repairs while your lease runsSee your lease');
    expect(html).not.toContain('<form');
  });

  it.each([
    ['invalid', 'Choose what it is and describe what happened.'],
    ['too-many-photos', 'Add up to 5 photos.'],
    ['bad-photo', 'Photos must be image files such as JPG or PNG.'],
  ])('says why it came back: %s', async (notice, text) => {
    const html = await form(notice);
    expect(html).toContain('role="alert"');
    expect(html).toContain(text);
  });
});
