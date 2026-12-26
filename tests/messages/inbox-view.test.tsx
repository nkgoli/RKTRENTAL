// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
const photos = vi.hoisted(() => ({ prepared: vi.fn() }));
vi.mock('@/components/look/photo', () => photos);

import { InboxView } from '@/components/messages/Inbox';
import type { Everyone, People } from '@/lib/messages/core';
import { pressButton } from '../press';
import { file, household, NOW, row, said, served, talker, team, thread } from './served';

type Server = ReturnType<typeof served>;
let server: Server;

const words = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim();
const address = () => window.location.pathname + window.location.search;
const pane = (name: string) => screen.getByRole('complementary', { name });
const list = () =>
  screen
    .getAllByRole('listitem')
    .filter((line) => line.querySelector('time'))
    .map((line) => [...line.querySelectorAll('a > span, time')].map(words));
const line = (name: RegExp) => screen.getByRole('link', { name });
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const log = () => screen.getByRole('log');
/** Everything in a conversation, one text for each group of messages. */
const talk = () =>
  [...log().firstElementChild!.children]
    .filter(({ tagName }) => tagName === 'DIV')
    .map((group) => [...group.children].map(words).filter(Boolean).join(' | '));

/** Opens the inbox where a link leads, with what the server says about it. */
function show(given: Server, path = '/inbox') {
  server = given;
  vi.stubGlobal('fetch', given.fetch);
  window.history.replaceState(null, '', path);
  const query = path.split('?')[1] ?? '';
  const asks = new URLSearchParams(query);
  if (asks.has('new') || asks.has('everyone')) asks.set('people', '1');
  return render(<InboxView inbox={given.inbox(asks.toString())} formKey="made-by-the-server" />);
}
/** At which side each group of messages stands. */
const sides = () =>
  [...log().firstElementChild!.children]
    .filter(({ tagName }) => tagName === 'DIV')
    .map(({ className }) => (/mine/.test(className) ? 'right' : 'left'));
const later = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

const kim = () => talker('Kim Lee', { phone: '(512) 555-0100' });
const withKim = (over = {}) =>
  thread([kim()], [said(1, 'When does the painter come?'), said(2, 'Any day works.')], over);
const office = () =>
  served({
    rows: [
      row(['Kim Lee'], 'Any day works.', { unread: true, at: '2026-12-24T15:02:00.000Z' }),
      row(['Dana Das', 'Sam Reed'], 'See you then.', {
        home: 'Maple Court 2B',
        no: '2B',
        by: 'You',
        at: '2026-12-22T15:00:00.000Z',
      }),
      row(['Mia Chen'], 'Thanks!', { home: null, no: '', at: '2026-11-02T15:00:00.000Z' }),
    ],
    notices: [
      {
        id: 'water',
        building: 'Maple Court',
        homes: 3,
        at: '2026-12-23T15:00:00.000Z',
        by: 'Jo',
        text: 'The water is off on Monday.',
      },
    ],
    threads: [
      withKim({ unread: true }),
      thread(
        [talker('Dana Das'), talker('Sam Reed')],
        [said(1, 'See you then.', { ...team, mine: true })],
      ),
    ],
  });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), shouldAdvanceTime: true });
  photos.prepared.mockReset().mockImplementation(async (photo: File) => ({
    large: photo,
    tile: `blob:${photo.name}`,
  }));
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === '(pointer: fine)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  const modal = HTMLDialogElement.prototype;
  modal.showModal = function () {
    this.open = true;
  };
  modal.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  Element.prototype.scrollTo = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the conversations', () => {
  it('stand in a list with what went to whole buildings, the newest first', () => {
    show(office());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Messages');
    expect(list()).toEqual([
      [
        '1A',
        'Kim Lee Maple Court (unread)',
        expect.stringMatching(/^\d+:02 [AP]M$/),
        'Any day works.',
      ],
      ['', 'Everyone at Maple Court', 'Yesterday', 'Jo: The water is off on Monday.'],
      ['2B', 'Dana Das, Sam Reed Maple Court', 'Tuesday', 'You: See you then.'],
      ['', 'Mia Chen', 'Nov 2', 'Thanks!'],
    ]);
    expect(
      ['Kim Lee', 'Everyone', 'Dana Das', 'Mia Chen'].map((name) =>
        line(new RegExp(name)).getAttribute('href'),
      ),
    ).toEqual(['/inbox?with=kim', '/inbox?sent=water', '/inbox?with=dana,sam', '/inbox?with=mia']);
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  });

  it('are said to be missing where there are none', () => {
    show(served());
    expect(screen.getByText('None yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'New message' }).getAttribute('href')).toBe(
      '/inbox?new=1',
    );
  });

  it('come in parts where there are many', async () => {
    const given = office();
    given.state.more = true;
    show(given);
    given.state.more = false;
    given.state.rows = [...given.state.rows, row(['Bo Lind'], 'Hello')];
    await pressButton('More');
    await waitFor(() => expect(line(/Bo Lind/)).toBeTruthy());
    expect(given.asked).toEqual(['rows=60']);
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  });

  it('open beside the list, and Back closes them', async () => {
    show(office());
    await userEvent.click(line(/Dana Das/));
    expect(address()).toBe('/inbox?with=dana%2Csam');
    await waitFor(() => expect(talk()).toHaveLength(1));
    expect(server.asked).toEqual(['with=dana%2Csam']);
    expect(line(/Dana Das, Sam Reed/).getAttribute('aria-current')).toBe('true');
    // The keyboard is where the answer goes.
    expect(document.activeElement).toBe(field());
    window.history.back();
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    expect(address()).toBe('/inbox');
    await userEvent.click(line(/Dana Das/));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(address()).toBe('/inbox'));
  });

  it('open in another tab for whoever asks for one', () => {
    show(office());
    const link = line(/Kim Lee/);
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(fireEvent.click(link)).toBe(false);
    expect(address()).toBe('/inbox?with=kim');
  });

  it('are seen once somebody looks at them, and can wait again', async () => {
    show(office(), '/inbox?with=kim');
    await waitFor(() => expect(server.seen).toEqual([{ with: 'kim', number: 2 }]));
    expect(list()[0][1]).toBe('Kim Lee Maple Court');
    await userEvent.click(screen.getByLabelText('More about Kim Lee'));
    await pressButton('Mark as unread');
    expect(server.seen.at(-1)).toEqual({ with: 'kim', unread: true });
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    expect(list()[0][1]).toBe('Kim Lee Maple Court (unread)');
  });

  it('are not seen behind another tab', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    show(office(), '/inbox?with=kim');
    await later(100);
    expect(server.seen).toEqual([]);
    hidden.mockReturnValue(false);
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(server.seen).toEqual([{ with: 'kim', number: 2 }]);
    hidden.mockRestore();
  });

  it('say so when they can’t be loaded, or aren’t there', async () => {
    show(office());
    server.faults.push('offline', { status: 500 });
    await userEvent.click(line(/Dana Das/));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This couldn’t be loaded. Try again',
    );
    await pressButton('Try again');
    expect(screen.getByRole('alert')).toBeTruthy();
    await pressButton('Try again');
    await waitFor(() => expect(talk()).toHaveLength(1));
    cleanup();
    show(office(), '/inbox?with=nobody');
    expect(words(pane('Not found'))).toContain('This isn’t one of your tenants.');
    cleanup();
    show(office(), '/inbox?with=dana,kim');
    expect(words(pane('Not found'))).toContain('These people don’t share a home.');
    cleanup();
    show(office(), '/inbox?sent=nothing');
    expect(pane('Not found')).toBeTruthy();
  });

  it('keep what is newest when an older answer comes late', async () => {
    show(office());
    const arrive = server.holdNext();
    await later(15_000);
    const [first, ...others] = server.state.rows;
    server.state.rows = [{ ...first, text: 'Never mind.' }, ...others];
    await later(15_000);
    expect(list()[0].at(-1)).toBe('Never mind.');
    await act(async () => arrive());
    expect(list()[0].at(-1)).toBe('Never mind.');
    expect(server.asked).toHaveLength(2);
  });

  it('get what is new while somebody looks at them, and not behind another tab', async () => {
    show(office(), '/inbox?with=kim');
    const answered = (number: number, text: string) => {
      const open = server.state.threads.kim;
      server.state.threads.kim = {
        ...open,
        unread: true,
        messages: [...open.messages, said(number, text)],
      };
    };
    answered(3, 'Or Friday?');
    await later(15_000);
    await waitFor(() => expect(talk().join()).toContain('Or Friday?'));
    await waitFor(() => expect(server.seen.at(-1)).toEqual({ with: 'kim', number: 3 }));
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    answered(4, 'Before noon.');
    const before = server.asked.length;
    await later(60_000);
    expect(server.asked).toHaveLength(before);
    hidden.mockReturnValue(false);
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(talk().join()).toContain('Before noon.'));
    hidden.mockRestore();
  });
});

describe('a conversation', () => {
  it('says who wrote what and when, day by day', () => {
    const messages = [
      said(1, 'Hello', { at: '2026-12-22T15:00:00.000Z' }),
      said(2, 'Is somebody there?', { at: '2026-12-22T15:01:00.000Z' }),
      said(3, 'Good morning!', { ...team, by: 'Jo Marsh', at: '2026-12-23T15:00:00.000Z' }),
      said(4, 'The water is off.', {
        ...team,
        mine: true,
        at: '2026-12-24T15:00:00.000Z',
        everyoneAt: 'Maple Court',
      }),
    ];
    show(
      served({ threads: [thread([talker('Kim Lee', { seen: 3 })], messages)] }),
      '/inbox?with=kim',
    );
    expect([...log().querySelectorAll('h3')].map(words)).toEqual([
      'Tue, Dec 22',
      'Yesterday',
      'Today',
    ]);
    const time = String.raw`\d+:\d\d [AP]M`;
    const groups = talk();
    // There is only one tenant it can be from. Whoever writes for the landlord has a name.
    expect(groups[0]).toMatch(
      new RegExp(`^Kim Lee \\| Hello \\| Is somebody there\\? \\| ${time}$`),
    );
    expect(groups[1]).toMatch(new RegExp(`^Jo Marsh \\| Good morning! \\| ${time}$`));
    expect(groups[2]).toMatch(
      new RegExp(`^You \\| Everyone at Maple Court \\| The water is off. \\| ${time} ?· ?Sent$`),
    );
    const heads = [...log().querySelectorAll('b')];
    expect(heads.map(({ className }) => className === 'sr-only')).toEqual([true, false, true]);
    // The landlord's side is one, whoever writes there.
    expect(sides()).toEqual(['left', 'right', 'right']);
  });

  it.each([
    [[{ seen: 2 }, { seen: 2 }], 'Seen'],
    [[{ seen: 2 }, { seen: 1 }], 'Seen by Kim'],
    [[{}, {}], 'Sent'],
    [[{ reach: 'none' }, { reach: 'none' }], 'Not delivered'],
    [[{ reach: 'none' }, {}], 'Sent'],
    [[{ mail: { state: 'sent', at: NOW, id: 'e' } }, {}], 'Emailed'],
  ] as const)('says what became of the last answer: %j', (over, fate) => {
    const [one, other] = over as readonly Parameters<typeof talker>[1][];
    const people = [talker('Kim Lee', one), talker('Sam Reed', other)];
    const messages = [said(1, 'Hi'), said(2, 'Hello', { ...team, mine: true }), said(3, 'Thanks')];
    show(served({ threads: [thread(people, messages)] }), '/inbox?with=kim,sam');
    expect(talk()[1]).toMatch(new RegExp(`· ?${fate}$`));
    // Only the last one, and nothing about what tenants wrote.
    expect(talk()[2]).not.toMatch(/Seen|Sent/);
  });

  it('shows the email to somebody without a login where none are sent', () => {
    const mail = { state: 'kept', at: NOW, id: 'mail-1' } as const;
    const people = [talker('Kim Lee', { reach: 'email', mail })];
    const messages = [said(1, 'Hello', { ...team, mine: true })];
    show(served({ threads: [thread(people, messages)] }), '/inbox?with=kim');
    const link = within(log()).getByRole('link', { name: 'View email to Kim' });
    expect(link.getAttribute('href')).toBe('/sandbox/mail/mail-1');
    expect(talk()[0]).not.toContain('Sent');
  });

  it('leads to the home, the page and the phone of whom it is with', async () => {
    show(office(), '/inbox?with=kim');
    const box = within(pane('Kim Lee'));
    const way = (name: string) => box.getByRole('link', { name }).getAttribute('href');
    expect(way('Maple Court 1A')).toBe('/properties?home=1a');
    expect(way('Call Kim Lee')).toBe('tel:5125550100');
    expect(way('Tenant’s page')).toBe('/tenants/kim');
    cleanup();
    const people = [kim(), talker('Sam Reed')];
    const home = { unitId: '1a', name: 'Maple Court 1A', no: '1A', left: true };
    show(served({ threads: [thread(people, [], { home })] }), '/inbox?with=kim,sam');
    const both = within(pane('Kim Lee, Sam Reed'));
    expect(words(both.getByRole('heading', { level: 2 }).parentElement!)).toBe(
      'Kim Lee, Sam ReedMaple Court 1A · Moved out',
    );
    expect(
      within(screen.getByLabelText('More about Kim Lee and Sam Reed').closest('details')!)
        .getAllByRole('link')
        .map((link) => [words(link), link.getAttribute('href')]),
    ).toEqual([
      ['Call Kim', 'tel:5125550100'],
      ['Only Kim', '/inbox?with=kim'],
      ['Only Sam', '/inbox?with=sam'],
      ['Kim’s page', '/tenants/kim'],
      ['Sam’s page', '/tenants/sam'],
    ]);
    // Nobody has written anything that could wait.
    expect(both.queryByRole('button', { name: 'Mark as unread' })).toBeNull();
  });

  it('goes back to what was said earlier', async () => {
    const given = served({
      threads: [thread([kim()], [said(3, 'Third'), said(4, 'Fourth')])],
      before: { kim: [said(1, 'First'), said(2, 'Second')] },
    });
    show(given, '/inbox?with=kim');
    given.faults.push({ status: 500 });
    await pressButton('Earlier');
    await pressButton('Try again');
    await waitFor(() => expect(talk()).toHaveLength(1));
    expect(talk()[0]).toContain('First | Second | Third | Fourth');
    expect(given.asked).toEqual(['with=kim&before=3', 'with=kim&before=3']);
    expect(screen.queryByRole('button', { name: /Earlier|Try again/ })).toBeNull();
  });

  it('opens web addresses and files elsewhere, and photos over the page', async () => {
    const files = [file('sink.jpg'), file('tap.png'), file('Invoice.pdf'), file('Rules.docx')];
    const text = 'See https://example.com/a?b=1, please.';
    show(served({ threads: [thread([kim()], [said(1, text, { files })])] }), '/inbox?with=kim');
    const inside = within(log());
    expect(
      inside
        .getAllByRole('link')
        .map((link) => [
          link.getAttribute('href'),
          link.getAttribute('target'),
          link.getAttribute('rel'),
        ]),
    ).toEqual([
      ['https://example.com/a?b=1', '_blank', 'noopener noreferrer nofollow'],
      ['/api/files/Invoice-pdf/preview', '_blank', 'noopener'],
      ['/api/files/Rules-docx/download', null, 'noopener'],
    ]);
    expect([...log().querySelectorAll('img')].map((one) => one.getAttribute('src'))).toEqual([
      '/api/files/sink-jpg/preview?small',
      '/api/files/tap-png/preview?small',
    ]);
    await pressButton('Open tap.png', log());
    const viewer = within(screen.getByRole('dialog', { name: 'Photos' }));
    expect(viewer.getByRole('img', { name: 'tap.png' }).getAttribute('src')).toBe(
      '/api/files/tap-png/preview',
    );
    expect(viewer.getByRole('link', { name: /^Download/ }).getAttribute('href')).toMatch(
      /^\/api\/files\/[\w-]+\/download$/,
    );
  });
});

describe('writing', () => {
  const open = (given = office()) => show(given, '/inbox?with=kim');

  it('is sent with Enter, and stands there at once', async () => {
    open();
    const go = server.hold();
    await userEvent.type(field(), 'On Friday{Shift>}{Enter}{/Shift}at nine.{Enter}');
    expect(field().value).toBe('');
    expect(document.activeElement).toBe(field());
    expect(talk().at(-1)).toBe('You | On Friday at nine. | Sending…');
    expect(server.sent).toEqual([
      { with: 'kim', key: expect.stringMatching(/^[\w-]{16,64}$/), text: 'On Friday\nat nine.' },
    ]);
    go();
    await waitFor(() => expect(talk().at(-1)).toMatch(/On Friday at nine\. \| .* ?· ?Sent$/));
    expect(talk()).toHaveLength(2);
  });

  it('begins a new line with Enter on a phone, where there is no other key for it', async () => {
    window.matchMedia = vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    open();
    await userEvent.type(field(), 'One{Enter}two');
    expect(field().value).toBe('One\ntwo');
    await pressButton('Send');
    expect(server.sent.map(({ text }) => text)).toEqual(['One\ntwo']);
  });

  it('leaves Enter to whoever is choosing a character with it', () => {
    open();
    fireEvent.change(field(), { target: { value: 'にほ' } });
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    expect(server.sent).toEqual([]);
  });

  it('sends nothing that is empty', async () => {
    open();
    await userEvent.type(field(), '   {Enter}');
    await pressButton('Send');
    expect(server.sent).toEqual([]);
    expect(document.activeElement).toBe(field());
  });

  it('arrives in the order it was written in', async () => {
    open();
    const go = server.hold();
    await userEvent.type(field(), 'First{Enter}');
    await userEvent.type(field(), 'Second{Enter}');
    // The second one waits for the first.
    expect(server.sent.map(({ text }) => text)).toEqual(['First']);
    expect(talk().slice(-2)).toEqual(['You | First | Sending…', 'You | Second | Sending…']);
    go();
    await waitFor(() => expect(server.sent.map(({ text }) => text)).toEqual(['First', 'Second']));
    await waitFor(() => expect(talk().join()).not.toContain('Sending…'));
  });

  it('can be tried again when nobody knows what became of it, and is still the same one', async () => {
    open();
    server.faults.push('offline', { status: 500 });
    await userEvent.type(field(), 'Friday{Enter}');
    expect(words(await screen.findByRole('alert'))).toBe('Not sentTry againRemove');
    await pressButton('Try again');
    expect(words(await screen.findByRole('alert'))).toBe('Not sentTry againRemove');
    await pressButton('Try again');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    const [first, ...others] = server.sent.map(({ key }) => key);
    expect(others).toEqual([first, first]);
    expect(talk().filter((group) => group.includes('Friday'))).toHaveLength(1);
  });

  it('goes back into the field when it was refused', async () => {
    open();
    server.faults.push({ status: 409, error: 'That’s a lot of messages. Try again in an hour.' });
    await userEvent.type(field(), 'Friday{Enter}');
    expect(words(await screen.findByRole('alert'))).toBe(
      'That’s a lot of messages. Try again in an hour.EditRemove',
    );
    await userEvent.type(field(), 'Or Monday');
    await pressButton('Edit');
    expect(field().value).toBe('Friday\nOr Monday');
    expect(screen.queryByRole('alert')).toBeNull();
    server.faults.push({ status: 409, error: 'This is gone. Reload the page.' });
    await userEvent.type(field(), '{Enter}');
    await screen.findByRole('alert');
    await pressButton('Remove');
    expect(talk()).toHaveLength(1);
    expect(field().value).toBe('');
  });

  it('asks before leaving with something that hasn’t arrived', async () => {
    open();
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    const go = server.hold();
    await userEvent.type(field(), 'Friday{Enter}');
    expect(leave()).toBe(true);
    go();
    await waitFor(() => expect(leave()).toBe(false));
  });

  it('keeps what was begun to each of them', async () => {
    open();
    await userEvent.type(field(), 'To Kim');
    await userEvent.click(line(/Dana Das/));
    await waitFor(() => expect(field().getAttribute('aria-label')).toBe('Message Dana and Sam'));
    expect(field().value).toBe('');
    await userEvent.type(field(), 'To both');
    await userEvent.click(line(/Kim Lee/));
    await waitFor(() => expect(field().value).toBe('To Kim'));
  });

  it('says who gets it by email, and who doesn’t get it', async () => {
    const people = [talker('Kim Lee', { reach: 'email' }), talker('Sam Reed', { reach: 'none' })];
    show(served({ threads: [thread(people, [])] }), '/inbox?with=kim,sam');
    const notes = () =>
      screen
        .getAllByRole('link', { name: 'Invite' })
        .map((link) => [words(link.parentElement!), link.getAttribute('href')]);
    expect(notes()).toEqual([
      ['Kim gets this by email. Invite', '/tenants/kim'],
      ['Sam has no login and won’t get this. Invite', '/tenants/sam'],
    ]);
    await userEvent.upload(
      screen.getByLabelText('Attach files'),
      new File(['%PDF'], 'Invoice.pdf', { type: 'application/pdf' }),
    );
    expect(notes()[0][0]).toBe('Kim gets this by email, without the files. Invite');
  });
});

describe('files', () => {
  const pdf = (name = 'Invoice.pdf') => new File(['%PDF'], name, { type: 'application/pdf' });
  const jpg = (name = 'sink.jpg') => new File(['photo'], name, { type: 'image/jpeg' });
  const chosen = () =>
    screen
      .getAllByRole('button', { name: /^Remove / })
      .map((button) => button.getAttribute('aria-label'));

  it('go along with a message, or on their own', async () => {
    show(office(), '/inbox?with=kim');
    await userEvent.upload(screen.getByLabelText('Attach files'), [jpg(), pdf()]);
    expect(chosen()).toEqual(['Remove sink.jpg', 'Remove Invoice.pdf']);
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'sink.jpg' }).getAttribute('src')).toBe(
        'blob:sink.jpg',
      ),
    );
    await pressButton('Send');
    await waitFor(() => expect(server.sent).toHaveLength(1));
    const [{ text, files }] = server.sent;
    expect(text).toBe('');
    expect((files as File[]).map(({ name }) => name)).toEqual(['sink.jpg', 'Invoice.pdf']);
    await waitFor(() => expect(talk().at(-1)).toContain('Invoice.pdf'));
    // Nobody has to wait until a photo has come back from the server.
    await waitFor(() =>
      expect(within(log()).getByRole('button', { name: 'Open sink.jpg' }).innerHTML).toContain(
        'src="blob:sink.jpg"',
      ),
    );
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
  });

  it('are refused before anything is sent, and can be taken away', async () => {
    show(office(), '/inbox?with=kim');
    const attach = (...files: File[]) =>
      userEvent.upload(screen.getByLabelText('Attach files'), files, { applyAccept: false });
    await attach(new File(['x'], 'song.mp3', { type: 'audio/mpeg' }));
    expect(screen.getByRole('alert').textContent).toBe(
      '“song.mp3” can’t be sent. Choose a photo, a PDF or a Word file.',
    );
    await attach(...[1, 2, 3, 4, 5].map((number) => pdf(`${number}.pdf`)));
    expect(screen.queryByRole('alert')).toBeNull();
    await attach(pdf('6.pdf'));
    expect(screen.getByRole('alert').textContent).toBe('A message can have up to 5 files.');
    expect(chosen()).toHaveLength(5);
    await pressButton('Remove 3.pdf');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(chosen()).toHaveLength(4);
    expect(document.activeElement).toBe(field());
  });

  it('can be dropped on it or pasted into it', async () => {
    show(office(), '/inbox?with=kim');
    const form = field().closest('form')!;
    fireEvent.drop(form, { dataTransfer: { files: [pdf()], types: ['Files'] } });
    expect(chosen()).toEqual(['Remove Invoice.pdf']);
    fireEvent.paste(field(), { clipboardData: { files: [jpg()], types: ['Files'] } });
    expect(chosen()).toEqual(['Remove Invoice.pdf', 'Remove sink.jpg']);
    // Text out of a document brings a picture of itself along.
    fireEvent.paste(field(), {
      clipboardData: { files: [jpg('text.jpg')], types: ['text/plain', 'Files'] },
    });
    expect(chosen()).toHaveLength(2);
    await waitFor(() => expect(screen.getByRole('img', { name: 'sink.jpg' })).toBeTruthy());
  });
});

const people: People = {
  buildings: [
    {
      id: 'maple',
      name: 'Maple Court',
      homes: [
        household(['Kim Lee'], '1A'),
        household(['Dana Das', 'Sam Reed'], '2B'),
        // They move in next month.
        household(['Mia Chen'], '3A', { living: false }),
      ],
    },
    {
      id: 'elm',
      name: '18 Elm Street',
      homes: [household(['Bo Lind'], '', { home: '18 Elm Street' })],
    },
  ],
  others: [
    household(['Ann Bell'], '1A', { living: false, left: true }),
    household(['Lee Wu'], '', { home: null, living: false }),
  ],
};
const picks = () =>
  within(screen.getByRole('group', { name: 'Tenants' }))
    .queryAllByRole('link')
    .map((link) => [words(link.querySelector('b')!), link.getAttribute('href')]);

describe('a new message', () => {
  const pick = () => screen.getByPlaceholderText<HTMLInputElement>('Name or home');
  it('goes to one of the homes, or to everyone in a building', async () => {
    const given = office();
    given.state.people = people;
    show(given);
    await userEvent.click(screen.getByRole('link', { name: 'New message' }));
    expect(address()).toBe('/inbox?new=1');
    await waitFor(() => expect(picks()).toHaveLength(5));
    expect(given.asked).toEqual(['people=1']);
    // Somebody can type right away.
    expect(document.activeElement).toBe(pick());
    expect(picks()).toEqual([
      ['Everyone', '/inbox?everyone=maple'],
      ['Kim Lee', '/inbox?with=kim'],
      ['Dana Das, Sam Reed', '/inbox?with=dana,sam'],
      ['Mia Chen', '/inbox?with=mia'],
      // Nobody else lives there: it would be the same.
      ['Bo Lind', '/inbox?with=bo'],
    ]);
    await userEvent.click(screen.getByRole('link', { name: /Kim Lee$/ }));
    expect(address()).toBe('/inbox?with=kim');
  });

  it('is found by typing, with who has moved out as well', async () => {
    const given = served({ people });
    show(given, '/inbox?new=1');
    const type = async (text: string) => {
      await userEvent.clear(pick());
      await userEvent.type(pick(), text);
      return picks().map(([name]) => name);
    };
    expect(await type('sam')).toEqual(['Dana Das, Sam Reed']);
    expect(await type('maple 2b')).toEqual(['Dana Das, Sam Reed']);
    expect(await type('everyone')).toEqual(['Everyone']);
    expect(await type('ann')).toEqual(['Ann Bell']);
    expect(screen.getByText('Moved out of Maple Court 1A')).toBeTruthy();
    expect(await type('lee')).toEqual(['Kim Lee', 'Lee Wu']);
    expect(await type('zoe')).toEqual([]);
    expect(screen.getByText('Nobody found')).toBeTruthy();
    // Enter opens the first one.
    await type('bo');
    await userEvent.keyboard('{Enter}');
    expect(address()).toBe('/inbox?with=bo');
  });

  it('needs somebody to go to', () => {
    show(served({ people: { buildings: [], others: [] } }), '/inbox?new=1');
    expect(screen.getByText('No tenants yet')).toBeTruthy();
    cleanup();
    // Where nobody lives anywhere, those who left are all there is.
    show(served({ people: { ...people, buildings: [] } }), '/inbox?new=1');
    expect(picks().map(([name]) => name)).toEqual(['Ann Bell', 'Lee Wu']);
  });
});

describe('a message to a whole building', () => {
  const notice: Everyone = {
    said: said(0, 'The water is off on Monday.', {
      ...team,
      id: 'new-1',
      mine: true,
      everyoneAt: 'Maple Court',
      files: [file('valve.jpg')],
    }),
    homes: [
      {
        members: 'kim',
        names: ['Kim Lee'],
        home: 'Maple Court 1A',
        no: '1A',
        seen: true,
        reached: true,
      },
      {
        members: 'dana,sam',
        names: ['Dana Das', 'Sam Reed'],
        home: 'Maple Court 2B',
        no: '2B',
        seen: false,
        reached: true,
      },
      {
        members: 'bo',
        names: ['Bo Lind'],
        home: 'Maple Court 3A',
        no: '3A',
        seen: false,
        reached: false,
      },
    ],
  };
  const homes = (name: string) =>
    within(screen.getByRole('group', { name })).getAllByRole('listitem').map(words);

  it('says where it goes before it is sent, and only its button sends it', async () => {
    const given = served({ people, everyone: [notice] });
    show(given, '/inbox?everyone=maple');
    expect(words(pane('Everyone at Maple Court').querySelector('header')!)).toBe(
      'Everyone at Maple Court2 homes',
    );
    // Not to who moves in next month.
    expect(homes('Homes')).toEqual(['1AKim Lee', '2BDana Das, Sam Reed']);
    expect(document.activeElement).toBe(field());
    await userEvent.type(field(), 'The water is off{Enter}on Monday.');
    expect(given.sent).toEqual([]);
    const go = given.hold();
    await pressButton('Send to 2 homes');
    expect(screen.getByRole('button', { name: 'Sending…' }).ariaBusy).toBe('true');
    // Pressed twice, it goes out once.
    await userEvent.click(screen.getByRole('button', { name: 'Sending…' }));
    go();
    await waitFor(() => expect(address()).toBe('/inbox?sent=new-1'));
    expect(given.sent).toEqual([
      { building: 'maple', key: expect.any(String), text: 'The water is off\non Monday.' },
    ]);
    await waitFor(() => expect(homes('Message')).toHaveLength(3));
  });

  it('stays as it is when it couldn’t be sent, and can be sent again', async () => {
    const given = served({ people });
    show(given, '/inbox?everyone=maple');
    given.faults.push('offline', { status: 409, error: 'Nobody lives there right now.' });
    await userEvent.type(field(), 'Hello');
    await pressButton('Send to 2 homes');
    expect((await screen.findByRole('alert')).textContent).toBe('Not sent. Try again.');
    expect(field().value).toBe('Hello');
    await pressButton('Send to 2 homes');
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Nobody lives there right now.'),
    );
    await pressButton('Send to 2 homes');
    await waitFor(() => expect(given.sent).toHaveLength(3));
    const [first, second, third] = given.sent.map(({ key }) => key);
    // Nobody knew what had become of the first one: it might have arrived. The second one hadn't.
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('is nothing where nobody lives', async () => {
    const empty = { ...people, buildings: [{ ...people.buildings[0], homes: [] }] };
    show(served({ people: empty }), '/inbox?everyone=maple');
    expect(words(pane('Everyone at Maple Court'))).toContain('Nobody lives there right now.');
    expect(screen.queryByRole('textbox')).toBeNull();
    cleanup();
    show(served({ people: empty }), '/inbox?everyone=elsewhere');
    expect(pane('Everyone')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('says afterwards who has seen it', async () => {
    const given = office();
    given.state.everyone.water = { ...notice, said: { ...notice.said, id: 'water' } };
    show(given);
    await userEvent.click(line(/^Everyone at/));
    await waitFor(() =>
      expect(words(pane('Everyone at Maple Court').querySelector('header')!)).toBe(
        'Everyone at Maple CourtSeen by 1 of 3 homes',
      ),
    );
    expect(homes('Message')).toEqual([
      '1AKim LeeSeen',
      '2BDana Das, Sam ReedNot yet',
      '3ABo LindNot delivered',
    ]);
    const box = within(pane('Everyone at Maple Court'));
    expect(box.getByRole('button', { name: 'Open valve.jpg' })).toBeTruthy();
    await userEvent.click(box.getByRole('link', { name: /Dana Das/ }));
    expect(address()).toBe('/inbox?with=dana%2Csam');
  });
});
