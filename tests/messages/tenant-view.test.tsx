// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
const photos = vi.hoisted(() => ({ prepared: vi.fn() }));
vi.mock('@/components/look/photo', () => photos);

import { TenantMessages } from '@/components/messages/TenantMessages';
import { pressButton } from '../press';
import { NOW, row, said, served, team, thread } from './served';

type Server = ReturnType<typeof served>;
let server: Server;

const words = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim();
const address = () => window.location.pathname + window.location.search;
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const talk = () =>
  [...screen.getByRole('log').firstElementChild!.children]
    .filter(({ tagName }) => tagName === 'DIV')
    .map((group) => [...group.children].map(words).filter(Boolean).join(' | '));
const mine = { by: 'Alex Rivera', mine: true };

/** Alex and Kim share a home, and Alex has something to say alone, too. */
const shared = () => {
  const own = { home: null, no: '', by: null };
  return served({
    rows: [
      row(['Kim Lee'], 'And the stairs?', { ...own, members: 'alex,kim' }),
      row([], 'About the lease', { ...own, members: 'alex', unread: true }),
    ],
    threads: [
      {
        ...thread(
          [],
          [
            said(1, 'The hall is dark.', mine),
            said(2, 'And the stairs?'),
            said(3, 'Fixed on Friday.', team),
          ],
        ),
        members: 'alex,kim',
        names: ['Kim Lee'],
        home: null,
      },
      { ...thread([], [said(1, 'About the lease', team)]), members: 'alex', names: [], home: null },
    ],
  });
};
const alone = (...messages: ReturnType<typeof said>[]) =>
  served({
    rows: [row([], '', { members: 'alex', at: null })],
    threads: [{ ...thread([], messages), members: 'alex', names: [], home: null }],
  });
const page = (given: Server, first: string, text?: string) => (
  <TenantMessages
    inbox={given.inbox(`with=${first}`)}
    manager="Jordan Mills"
    formKey="made-by-the-server"
    text={text}
  />
);
function show(given: Server, first: string, path = '/messages', text?: string) {
  server = given;
  vi.stubGlobal('fetch', given.fetch);
  window.history.replaceState(null, '', path);
  render(page(given, first, text));
}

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
  HTMLDialogElement.prototype.close = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a tenant’s messages', () => {
  it('begin with an empty box to whoever manages the home', async () => {
    show(alone(), 'alex');
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(talk()).toEqual([]);
    expect(field().getAttribute('aria-label')).toBe('Message Jordan Mills');
    await userEvent.type(field(), 'Hello{Enter}');
    await waitFor(() => expect(talk()).toHaveLength(1));
    expect(server.sent).toEqual([{ with: 'alex', key: expect.any(String), text: 'Hello' }]);
  });

  it('are said by them, by who lives with them and by the landlord', () => {
    show(shared(), 'alex,kim');
    const time = String.raw`\d+:\d\d [AP]M`;
    const [one, other, answer] = talk();
    expect(one).toMatch(new RegExp(`^You \\| The hall is dark. \\| ${time}$`));
    expect(other).toMatch(new RegExp(`^Kim Lee \\| And the stairs\\? \\| ${time}$`));
    expect(answer).toMatch(new RegExp(`^Jordan Mills \\| Fixed on Friday. \\| ${time}$`));
    // Only their own stand at their side. Whoever else wrote has a name.
    const names = [...screen.getByRole('log').querySelectorAll('b')];
    expect(names.map(({ className }) => className === 'sr-only')).toEqual([true, false, false]);
    const groups = names.map((name) => name.closest('[class*=group]')!);
    expect(groups.map(({ className }) => /mine/.test(className))).toEqual([true, false, false]);
  });

  it('don’t say who has read them', () => {
    show(alone(said(1, 'Hello', mine)), 'alex');
    expect(talk().join()).not.toMatch(/Seen|Sent|Emailed/);
  });

  it('can be with everybody in the home or with nobody else', async () => {
    show(shared(), 'alex,kim');
    const tabs = within(screen.getByRole('navigation', { name: 'Conversations' }));
    const names = () =>
      tabs.getAllByRole('link').map((link) => [words(link), link.getAttribute('aria-current')]);
    expect(names()).toEqual([
      ['You and Kim', 'page'],
      ['Only you (unread)', null],
    ]);
    await userEvent.type(field(), 'To all of you');
    await userEvent.click(tabs.getByRole('link', { name: /^Only you/ }));
    expect(address()).toBe('/messages?with=alex');
    await waitFor(() => expect(talk()).toHaveLength(1));
    expect(talk()[0]).toContain('About the lease');
    expect(field().value).toBe('');
    await userEvent.click(tabs.getByRole('link', { name: 'You and Kim' }));
    expect(field().value).toBe('To all of you');
  });

  it('keep their places, whichever was written in last', () => {
    const newest = shared();
    newest.state.rows.reverse();
    show(newest, 'alex,kim');
    const tabs = within(screen.getByRole('navigation', { name: 'Conversations' }));
    expect(tabs.getAllByRole('link').map(words)).toEqual(['You and Kim', 'Only you (unread)']);
  });

  it('are always one of their own, whatever the address says', () => {
    show(shared(), 'alex,kim', '/messages?with=somebody');
    expect(screen.getByRole('log').getAttribute('aria-label')).toBe('Messages with Kim Lee');
  });

  it('have the question in the box that a button elsewhere asked', async () => {
    show(alone(), 'alex', '/messages?ask=renew', 'I’d like to renew my lease.');
    expect(field().value).toBe('I’d like to renew my lease.');
    await waitFor(() => expect(address()).toBe('/messages'));
    await pressButton('Send');
    expect(server.sent[0].text).toBe('I’d like to renew my lease.');
    expect(field().value).toBe('');
  });
});

describe('before the page’s script is there', () => {
  let root: Root | undefined;
  let box: HTMLElement;
  afterEach(async () => {
    await act(async () => root?.unmount());
    box.remove();
  });
  /** As the server sends it, filled in by somebody, and then taken over by the script. */
  async function opened(fill: (form: HTMLFormElement) => void, text?: string) {
    server = alone();
    vi.stubGlobal('fetch', server.fetch);
    window.history.replaceState(null, '', '/messages');
    box = document.body.appendChild(document.createElement('div'));
    box.innerHTML = renderToString(page(server, 'alex', text));
    const form = box.querySelector('form')!;
    const sends = {
      to: form.getAttribute('action'),
      how: [form.method, form.enctype],
      what: Object.fromEntries(new FormData(form)),
    };
    fill(form);
    await act(async () => {
      root = hydrateRoot(box, page(server, 'alex', text));
    });
    return sends;
  }

  it('the form is sent by itself', async () => {
    expect(await opened(() => {})).toEqual({
      to: '/api/messages',
      how: ['post', 'multipart/form-data'],
      what: { with: 'alex', key: 'made-by-the-server', text: '', file: expect.any(File) },
    });
  });

  it('nothing is in the box yet that would be in the way of who begins to write', async () => {
    let begun: string | undefined;
    await opened((form) => (begun = form.querySelector('textarea')!.value), 'About the lease');
    expect(begun).toBe('');
    expect(field().value).toBe('About the lease');
  });

  it('what somebody has written and chosen by then is kept', async () => {
    await opened((form) => {
      form.querySelector('textarea')!.value = 'The tap drips';
      const chosen = form.querySelector<HTMLInputElement>('[type=file]')!;
      const files = [new File(['%PDF'], 'Offer.pdf', { type: 'application/pdf' })];
      Object.defineProperty(chosen, 'files', { value: files });
      // jsdom builds a form’s data without what a test puts there by itself.
      vi.spyOn(FormData.prototype, 'getAll').mockReturnValue(files);
    }, 'I’d like to renew my lease.');
    vi.restoreAllMocks();
    expect(field().value).toBe('The tap drips');
    expect(screen.getByRole('button', { name: 'Remove Offer.pdf' })).toBeTruthy();
    await userEvent.type(field(), ' again');
    expect(field().value).toBe('The tap drips again');
  });
});
