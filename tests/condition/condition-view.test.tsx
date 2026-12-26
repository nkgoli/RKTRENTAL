// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  loadConditionAction: vi.fn(),
  startReportAction: vi.fn(),
  addRoomAction: vi.fn(),
  renameRoomAction: vi.fn(),
  removeRoomAction: vi.fn(),
  addNoteAction: vi.fn(),
  removeEntryAction: vi.fn(),
  confirmReportAction: vi.fn(),
}));
const server = vi.hoisted(() => ({ load: vi.fn(), session: vi.fn() }));
vi.mock('@/components/condition/actions', () => actions);
vi.mock('@/lib/condition/load', () => ({ loadCondition: server.load }));
vi.mock('@/lib/auth/access', () => ({
  requireTeam: async () => server.session('MANAGER'),
  requireTenantRole: async () => server.session('TENANT'),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
  usePathname: () => '/leases/lease-1/condition',
}));

import LeaseConditionPage from '@/app/(manager)/leases/[id]/condition/page';
import TenantConditionPage from '@/app/(tenant)/condition/page';
import { Condition } from '@/components/condition/Condition';
import { PageHeaderContext } from '@/components/shell/PageHeader';
import { ToastProvider } from '@/components/ui';
import type { Entry, Report, Room } from '@/lib/condition/core';
import type { ConditionView } from '@/lib/condition/load';
import { pressButton } from '../press';

const entry = (id: string, over: Partial<Entry> = {}): Entry => ({
  id,
  by: 'Jordan Mills',
  side: 'LANDLORD',
  on: '2026-12-16T15:00:00.000Z',
  mine: true,
  text: null,
  photo: null,
  ...over,
});
const room = (name: string, entries: Entry[] = [], before: Entry[] = []): Room => ({
  id: name.toLowerCase(),
  name,
  entries,
  before,
});
const kitchen = () =>
  room('Kitchen', [
    entry('e1', { photo: 'p1' }),
    entry('e2', { text: 'Small chip', by: 'Alex Rivera', side: 'TENANT', mine: false }),
    entry('e3', { text: 'New tap' }),
  ]);
const report = (over: Partial<Report> = {}): Report => ({
  id: 'report-1',
  version: 4,
  rooms: [room('Entry'), kitchen()],
  confirmed: { LANDLORD: null, TENANT: null },
  closed: false,
  ...over,
});
const view = (over: Partial<ConditionView> = {}): ConditionView => ({
  leaseId: 'lease-1',
  at: 'MOVE_IN',
  side: 'LANDLORD',
  home: 'Maple Court 4B',
  tenants: ['Alex Rivera'],
  day: '2026-12-15',
  report: report(),
  open: true,
  moveOut: true,
  ...over,
});
/** Shows a report; what the server says from then on is `next`. */
const show = (over: Partial<ConditionView> = {}, path = '/leases/lease-1/condition?') => {
  const given = view(over);
  actions.loadConditionAction.mockResolvedValue(given);
  render(
    <ToastProvider>
      <Condition view={given} path={path} />
    </ToastProvider>,
  );
  return {
    next: (report: Report | null) =>
      actions.loadConditionAction.mockResolvedValue(view({ ...over, report })),
  };
};
const area = (name: string) => screen.getByRole('region', { name });
const words = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim();
const texts = (elements: Iterable<Element>) => [...elements].map(words);
const names = (within_: HTMLElement) =>
  within(within_)
    .queryAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? words(button));
const jpg = (name: string, type = 'image/jpeg', size?: number) => {
  const file = new File(['photo'], name, { type });
  if (size) Object.defineProperty(file, 'size', { value: size });
  return file;
};

beforeEach(() => {
  vi.resetAllMocks();
  window.matchMedia = vi.fn(() => ({ matches: true })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  HTMLElement.prototype.scrollTo = vi.fn() as typeof HTMLElement.prototype.scrollTo;
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
  for (const action of Object.values(actions)) action.mockResolvedValue({ saved: true });
});
afterEach(cleanup);

describe('a move-in', () => {
  it('shows each room with its photos and notes, and what can be done', () => {
    show();
    expect(texts(screen.getAllByRole('heading', { level: 2 }))).toContain('Kitchen');
    const parts = within(area('Kitchen'));
    expect(
      parts.getByRole('link', { name: 'Kitchen, move-in, photo 1' }).getAttribute('href'),
    ).toBe('/api/files/p1/preview');
    expect(texts(parts.getAllByRole('listitem')).filter((text) => text.includes(','))).toEqual([
      'Small chipAlex Rivera, Dec 16, 2026',
      'New tapJordan Mills, Dec 16, 2026',
    ]);
    // Only what is their own can be taken away.
    expect(names(area('Kitchen'))).toEqual([
      'Add a note about Kitchen',
      'Rename',
      'RemoveNot empty',
      'Remove note: New tap',
    ]);
    expect(parts.getByLabelText('Add photos of Kitchen')).toBeTruthy();
    expect(names(area('Entry'))).toEqual(['Add a note about Entry', 'Rename', 'Remove']);
    expect(texts(screen.getByRole('navigation', { name: 'Condition' }).children)).toEqual([
      'Move-in',
      'Move-out',
    ]);
    const [first, second] = within(
      screen.getByRole('navigation', { name: 'Condition' }),
    ).getAllByRole('link');
    expect(first.getAttribute('aria-current')).toBe('page');
    expect(second.getAttribute('href')).toBe('/leases/lease-1/condition?at=move-out');
    expect(screen.getByText('Dec 15, 2026').tagName).toBe('TIME');
    const side = area('Confirmation');
    expect(texts(side.querySelectorAll('dl > div'))).toEqual([
      'LandlordNot confirmed',
      'TenantNot confirmed',
    ]);
    expect(within(side).getByRole('link', { name: 'PDF' }).getAttribute('href')).toBe(
      '/api/condition/report-1',
    );
  });

  it('takes a note', async () => {
    const { next } = show();
    await pressButton('Add a note about Entry');
    const box = within(area('Entry')).getByRole('textbox', { name: 'Note' });
    expect(document.activeElement).toBe(box);
    await userEvent.type(box, 'Scuffed wall');
    next(report({ rooms: [room('Entry', [entry('e4', { text: 'Scuffed wall' })]), kitchen()] }));
    await pressButton('Save', area('Entry'));
    expect(actions.addNoteAction).toHaveBeenCalledWith('entry', 'Scuffed wall');
    expect(await screen.findByRole('button', { name: 'Remove note: Scuffed wall' })).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    // Escape puts it away without asking anybody.
    await pressButton('Add a note about Entry');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(actions.addNoteAction).toHaveBeenCalledTimes(1);
  });

  it('keeps what was typed when it is refused, and shows what others did meanwhile', async () => {
    const { next } = show();
    actions.addNoteAction.mockResolvedValue({ message: 'This is confirmed.' });
    await pressButton('Add a note about Kitchen');
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'A stain');
    next(report({ rooms: [room('Hall'), kitchen()] }));
    await pressButton('Save');
    expect(await screen.findByText('This is confirmed.')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Hall' })).toBeTruthy();
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' }).value).toBe(
      'A stain',
    );
    actions.addNoteAction.mockRejectedValue(new Error('offline'));
    await pressButton('Save');
    expect(await screen.findByText('That didn’t work. Try again.')).toBeTruthy();
  });

  it('changes its rooms', async () => {
    show();
    fireEvent.click(within(area('Entry')).getByRole('button', { name: 'Rename' }));
    const name = within(area('Entry')).getByRole<HTMLInputElement>('textbox', { name: 'Name' });
    expect(name.value).toBe('Entry');
    await userEvent.clear(name);
    await userEvent.type(name, 'Hall');
    await pressButton('Save');
    expect(actions.renameRoomAction).toHaveBeenCalledWith('entry', 'Hall');
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());

    await pressButton('Remove', area('Entry'));
    expect(actions.removeRoomAction).toHaveBeenCalledWith('entry');
    expect(
      within(area('Kitchen')).getByRole<HTMLButtonElement>('button', { name: /^Remove ?Not empty/ })
        .disabled,
    ).toBe(true);

    await pressButton('Add room');
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Balcony');
    await pressButton('Save');
    expect(actions.addRoomAction).toHaveBeenCalledWith('report-1', 'Balcony');
    expect(await screen.findByRole('button', { name: 'Add room' })).toBeTruthy();
  });

  it('takes a photo away from the full screen, after a question', async () => {
    const { next } = show();
    await userEvent.click(screen.getByRole('link', { name: 'Kitchen, move-in, photo 1' }));
    const viewer = screen.getByRole('dialog', { name: 'Photos' });
    expect(words(viewer.querySelector('footer')!)).toBe(
      'Kitchen, move-inJordan Mills, Dec 16, 2026',
    );
    await pressButton('Remove photo', viewer);
    next(report({ rooms: [room('Entry'), room('Kitchen')] }));
    await pressButton('Remove', screen.getByRole('dialog', { name: 'Remove this photo?' }));
    expect(actions.removeEntryAction).toHaveBeenCalledWith('e1');
    await waitFor(() => expect(screen.queryByRole('link', { name: /photo 1/ })).toBeNull());
    expect(viewer.hasAttribute('open')).toBe(false);
  });
});

describe('photos from a phone', () => {
  const choose = (files: File[], to = 'Kitchen') =>
    fireEvent.change(screen.getByLabelText(`Add photos of ${to}`), { target: { files } });
  /** Answers one after the other, as a test lets it. */
  const answers = () => {
    const waiting: ((answer: Response | Error) => void)[] = [];
    const sent: FormData[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_address: string, { body }: { body: FormData }) =>
          new Promise<Response>((done, fail) => {
            sent.push(body);
            waiting.push((answer) => (answer instanceof Error ? fail(answer) : done(answer)));
          }),
      ),
    );
    return {
      sent,
      answer: async (answer: Response | Error) => {
        await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
        waiting.shift()!(answer);
      },
      open: () => waiting.length,
    };
  };
  const kept = (id: string) => Response.json({ id }, { status: 201 });
  afterEach(() => vi.unstubAllGlobals());

  it('are sent two at a time while somebody goes on', async () => {
    const { next } = show();
    const { sent, answer, open } = answers();
    choose([jpg('1.jpg'), jpg('2.jpg'), jpg('3.jpg')]);
    expect(within(area('Kitchen')).getAllByText('Sending…')).toHaveLength(3);
    await waitFor(() => expect(open()).toBe(2));
    expect(sent.map((body) => body.get('room'))).toEqual(['kitchen', 'kitchen']);
    // Nobody confirms what hasn't arrived.
    expect(
      within(area('Confirmation')).getByRole<HTMLButtonElement>('button', { name: 'Confirm' })
        .disabled,
    ).toBe(true);
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);

    await answer(kept('p2'));
    await waitFor(() => expect(sent).toHaveLength(3));
    await answer(kept('p3'));
    expect(actions.loadConditionAction).not.toHaveBeenCalled();
    const arrived = ['p1', 'p2', 'p3', 'p4'].map((photo) => entry(photo, { photo }));
    next(report({ rooms: [room('Entry'), room('Kitchen', arrived)] }));
    await answer(kept('p4'));
    await waitFor(() =>
      expect(within(area('Kitchen')).getAllByRole('link', { name: /photo/ })).toHaveLength(4),
    );
    expect(screen.queryByText('Sending…')).toBeNull();
    expect(actions.loadConditionAction).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      const free = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(free);
      expect(free.defaultPrevented).toBe(false);
    });
  });

  it('can be sent again when the connection was lost, or left out', async () => {
    show();
    const { sent, answer } = answers();
    choose([jpg('1.jpg'), jpg('2.jpg')]);
    await answer(new TypeError('Failed to fetch'));
    await answer(new Response('', { status: 502 }));
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2),
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Leave this photo out' })[0]);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    await pressButton('Try again');
    await waitFor(() => expect(sent).toHaveLength(3));
    await answer(kept('p2'));
    await waitFor(() => expect(screen.queryByText('Sending…')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('are refused in words', async () => {
    show();
    const { answer, open } = answers();
    choose([jpg('photo.heic', 'image/heic')]);
    expect(within(area('Kitchen')).getByRole('alert').textContent).toBe(
      'Choose photos as JPG or PNG.',
    );
    choose([jpg('large.jpg', 'image/jpeg', 25 * 1024 * 1024 + 1)]);
    expect(screen.getByRole('alert').textContent).toBe('A photo can have up to 25 MB.');
    expect(open()).toBe(0);
    choose([jpg('broken.jpg')]);
    expect(within(area('Kitchen')).queryByRole('alert')).toBeNull();
    await answer(Response.json({ error: 'Choose a JPG or PNG photo.' }, { status: 409 }));
    expect(await screen.findByText('Choose a JPG or PNG photo.')).toBeTruthy();
    expect(screen.queryByText('Sending…')).toBeNull();
  });
});

describe('confirming', () => {
  const confirmed = (by: string) => ({ by, on: '2026-12-16T18:00:00.000Z' });

  it('is one press for the first, about what they saw', async () => {
    const { next } = show();
    next(report({ version: 4, confirmed: { LANDLORD: confirmed('Jordan Mills'), TENANT: null } }));
    await pressButton('Confirm', area('Confirmation'));
    expect(actions.confirmReportAction).toHaveBeenCalledWith('report-1', 4);
    expect(await screen.findByText('Move-in confirmed')).toBeTruthy();
    await waitFor(() =>
      expect(words(area('Confirmation'))).toBe(
        'LandlordJordan MillsDec 16, 2026TenantNot confirmedPDF',
      ),
    );
  });

  it('asks the last one, and then nothing can be changed', async () => {
    const both = { LANDLORD: confirmed('Jordan Mills'), TENANT: confirmed('Alex Rivera') };
    const { next } = show({ report: report({ confirmed: { ...both, LANDLORD: null } }) });
    await pressButton('Confirm', area('Confirmation'));
    expect(actions.confirmReportAction).not.toHaveBeenCalled();
    const question = screen.getByRole('dialog', { name: 'Confirm the move-in condition?' });
    expect(words(question)).toContain('Nobody can change it after that.');
    expect(words(question)).toContain('1 photo, 2 notes');
    next(report({ confirmed: both, closed: true }));
    await pressButton('Confirm', question);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add room' })).toBeNull());
    expect(names(area('Kitchen'))).toEqual([]);
    expect(screen.queryByLabelText('Add photos of Kitchen')).toBeNull();
    expect(within(area('Entry')).getByText('Nothing added')).toBeTruthy();
    expect(names(area('Confirmation'))).toEqual([]);
    await userEvent.click(screen.getByRole('link', { name: 'Kitchen, move-in, photo 1' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Photos' })).queryByRole('button', {
        name: 'Remove photo',
      }),
    ).toBeNull();
  });

  it('needs something to look at', () => {
    show({ report: report({ rooms: [room('Entry')] }) });
    const side = within(area('Confirmation'));
    expect(side.getByRole<HTMLButtonElement>('button', { name: 'Confirm' }).disabled).toBe(true);
    expect(side.queryByRole('link', { name: 'PDF' })).toBeNull();
  });
});

describe('a move-out', () => {
  it('stands beside how it was at first', () => {
    show({
      at: 'MOVE_OUT',
      report: report({
        rooms: [
          room(
            'Kitchen',
            [entry('e9', { text: 'Oven cleaned' })],
            [entry('e1', { photo: 'p1' }), entry('e2', { text: 'Small chip' })],
          ),
          room('Bedroom', [], [entry('e5', { photo: 'p5' })]),
          room('Entry', [entry('e6', { photo: 'p6' })]),
          room('Bathroom'),
        ],
      }),
    });
    const columns = (name: string) =>
      texts([...area(name).querySelectorAll('h3')].map((title) => title.parentElement!));
    expect(columns('Kitchen')).toEqual([
      'Move-inSmall chipJordan Mills, Dec 16, 2026',
      'Move-outOven cleanedJordan Mills, Dec 16, 2026',
    ]);
    expect(columns('Bedroom')).toEqual(['Move-in', 'Move-outNothing added']);
    expect(columns('Entry')).toEqual(['Move-inNothing added', 'Move-out']);
    expect(columns('Bathroom')).toEqual([]);
    // What was written down at first stays as it is.
    expect(screen.queryByRole('button', { name: 'Remove note: Small chip' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove note: Oven cleaned' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Kitchen, move-in, photo 1' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Entry, move-out, photo 1' })).toBeTruthy();
  });
});

describe('before there is a report', () => {
  it('can be begun', async () => {
    const { next } = show({ report: null, moveOut: false, day: null });
    expect(screen.getByRole('heading', { name: 'No photos yet' })).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(document.querySelector('time')).toBeNull();
    next(report());
    await pressButton('Start');
    expect(actions.startReportAction).toHaveBeenCalledWith('lease-1', 'move-in');
    expect(await screen.findByRole('heading', { name: 'Kitchen' })).toBeTruthy();
  });

  it('has nothing to press where it is too late', () => {
    show({ report: null, open: false });
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the pages', () => {
  const manager = { organizationId: 'org-1', subjectId: 'user-1', name: 'Jordan', role: 'MANAGER' };
  beforeEach(() =>
    server.session.mockImplementation((role: string) =>
      role === 'MANAGER' ? manager : { ...manager, role, name: 'Alex', tenantId: 'tenant-1' },
    ),
  );
  const managers = (at?: string) =>
    LeaseConditionPage({
      params: Promise.resolve({ id: 'lease-1' }),
      searchParams: Promise.resolve({ at }),
    });
  const tenants = (query: { lease?: string; at?: string }) =>
    TenantConditionPage({ searchParams: Promise.resolve(query) });

  it('head the landlord’s with the home, and lead back to the lease', async () => {
    server.load.mockResolvedValue(view({ at: 'MOVE_OUT', tenants: ['Alex Rivera', 'Ben Osei'] }));
    const head = vi.fn();
    render(
      <PageHeaderContext.Provider value={head}>
        <ToastProvider>{await managers('move-out')}</ToastProvider>
      </PageHeaderContext.Provider>,
    );
    expect(head).toHaveBeenCalledWith({
      title: 'Maple Court 4B · Move-out',
      meta: 'Alex Rivera, Ben Osei',
      back: { href: '/leases/lease-1', label: 'Lease' },
      actions: [],
    });
    expect(server.load).toHaveBeenCalledWith(
      { organizationId: 'org-1', side: 'LANDLORD', id: 'user-1', name: 'Jordan' },
      'lease-1',
      'MOVE_OUT',
    );
    await managers('whatever');
    expect(server.load.mock.lastCall![2]).toBe('MOVE_IN');
  });

  it('are the tenant’s own', async () => {
    server.load.mockResolvedValue(view({ side: 'TENANT' }));
    render(<ToastProvider>{await tenants({ lease: 'lease-1' })}</ToastProvider>);
    expect(screen.getByRole('link', { name: 'Move-out' }).getAttribute('href')).toBe(
      '/condition?lease=lease-1&at=move-out',
    );
    expect(server.load).toHaveBeenCalledWith(
      { organizationId: 'org-1', side: 'TENANT', id: 'tenant-1', name: 'Alex' },
      'lease-1',
      'MOVE_IN',
    );
  });

  it('are not there for anybody else', async () => {
    server.load.mockResolvedValue(null);
    await expect(managers()).rejects.toThrow('not found');
    await expect(tenants({ lease: 'of-another' })).rejects.toThrow('not found');
    server.load.mockClear();
    await expect(tenants({})).rejects.toThrow('not found');
    expect(server.load).not.toHaveBeenCalled();
  });
});
