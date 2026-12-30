// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  market: vi.fn(),
  choose: vi.fn(),
  screen: vi.fn(),
  report: vi.fn(),
  rules: vi.fn(),
  invite: vi.fn(),
  write: vi.fn(),
  offer: vi.fn(),
  remind: vi.fn(),
  answer: vi.fn(),
  withdraw: vi.fn(),
  apply: vi.fn(),
  declineForm: vi.fn(),
  decline: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(manager)/leasing/actions', () => ({
  loadLeasingAction: mocks.load,
  loadMarketAction: mocks.market,
  chooseAction: mocks.choose,
  screenAction: mocks.screen,
  saveReportAction: mocks.report,
  saveRulesAction: mocks.rules,
  inviteAction: mocks.invite,
  writeLeaseAction: mocks.write,
  sendOfferAction: mocks.offer,
  remindOfferAction: mocks.remind,
  answerOfferAction: mocks.answer,
  withdrawOfferAction: mocks.withdraw,
  saveApplicationAction: mocks.apply,
  declineFormAction: mocks.declineForm,
  declineAction: mocks.decline,
}));

import { LeasingView } from '@/components/leasing/LeasingView';
import { ToastProvider } from '@/components/ui';
import type { Leasing } from '@/lib/leasing/types';
import { TODAY, vacant } from '../homes/sample';
import { pressButton } from '../press';
import { company } from '../support/company';
import { applicant, invitedAs, leasing, listed, offer, paper, toFill, toRenew } from './sample';

const mia = applicant('mia');
const bo = applicant('bo', {
  ...{ stage: 'awaiting-consent', incomeCents: 410_000, credit: null },
  ...{ background: null, evictions: null },
});
const all = leasing([
  toFill('1a', { applicants: [mia, bo], before: 'old' }),
  toFill('1b', { free: '2026-10-01' }),
  toRenew('2a'),
  toRenew('2b', { to: '2027-02-28', offer: offer() }),
  toRenew('3a', { paper: paper({ state: 'signed', who: 'Alex Rivera' }) }),
]);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date(`${TODAY}T18:00:00Z`), toFake: ['Date'] });
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  mocks.load.mockResolvedValue(all);
  mocks.market.mockResolvedValue({
    ...{ count: 9, lowCents: 170_000, highCents: 200_000, sample: false },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** What the form for telling somebody no begins with. */
const declining = (id: string, reason: string) => ({
  ...{ id, email: `${id}@example.com`, asks: false },
  letter: {
    ...{ to: `${id[0].toUpperCase()}${id.slice(1)} Lee`, home: 'Maple Court · Unit 1A' },
    ...{ state: 'TX', from: 'Harbor Homes', reasons: [reason], other: '' },
    ...{ short: { incomeTimes: null, credit: null }, company: null, score: null },
  },
});
const sender = company();
const told = (...sent: string[]) => ({ sent, test: false, problems: [] });
const show = (address = '/leasing', given: Leasing = all) => {
  window.history.replaceState(null, '', address);
  return render(
    <ToastProvider>
      <LeasingView leasing={given} />
    </ToastProvider>,
  );
};
const address = () => window.location.pathname + window.location.search;
const box = (no: string) => screen.getByRole('complementary', { name: `Maple Court ${no}` });
const beside = (no: string) => within(box(no));
const group = (name: string) => within(screen.getByRole('region', { name }));
const words = (elements: Iterable<Element>) => [...elements].map(({ textContent }) => textContent);
/** Each row: the home, its step, and what can be done about it. */
const rows = (name: string) =>
  group(name)
    .getAllByRole('listitem')
    .map((row) => [...row.children].map(({ textContent }) => textContent).join(' | '));
const cells = (no: string) =>
  beside(no)
    .getAllByRole('row')
    .map((row) => words((row as HTMLTableRowElement).cells));
/** What a part of the panel says, line by line. */
const part = (name: string, no: string) =>
  words(
    beside(no)
      .getByRole('heading', { name })
      .closest('section')!
      .querySelectorAll('[class*="line"]'),
  );
/** What can be done in a panel, in order; what the menu holds comes last. */
const deeds = (no: string) => {
  const menu = box(no).querySelector('details')!;
  const items = words(menu.querySelectorAll('li'));
  const beforeIt = [...menu.parentElement!.children].filter((one) => one !== menu);
  return [words(beforeIt), items];
};
const sent = (action: typeof mocks.load) =>
  action.mock.lastCall!.map((value) =>
    value instanceof FormData ? Object.fromEntries(value) : value,
  );

describe('Leasing', () => {
  it('has the homes to fill and the leases to renew, each with its step and what is next', () => {
    show();
    expect(words(screen.getAllByRole('heading'))).toEqual(['Leasing', 'To fill', 'To renew']);
    expect(rows('To fill')).toEqual([
      '1AMaple Court$1,850 a month | Applied · 2 applicants | Compare',
      '1BMaple Court$1,850 a month | Vacant · Since Oct 1 | List',
    ]);
    expect(rows('To renew')).toEqual([
      '2AMaple CourtAlex Rivera | Ending · Jan 31 | Offer',
      '2BMaple CourtAlex Rivera | Offered · Tuesday | Remind',
      '3AMaple CourtAlex Rivera | Renewed · To Jan 2028 | ',
    ]);
    expect(
      screen.getAllByRole('button', { name: /: Maple Court/ }).map((one) => one.ariaLabel),
    ).toEqual([
      'Compare: Maple Court 1A',
      'List: Maple Court 1B',
      'Offer: Maple Court 2A',
      'Remind: Maple Court 2B',
    ]);
  });

  it('says so when there is nothing to do', () => {
    show('/leasing', leasing([]));
    expect(screen.getByText('Nothing to fill or renew')).toBeTruthy();
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('opens a home beside the list, and leaves the keyboard on it', async () => {
    show();
    const row = () => screen.getByRole('link', { name: /^1B/ });
    await userEvent.click(row());
    expect(address()).toBe('/leasing?home=1b');
    expect(row().getAttribute('aria-current')).toBe('true');
    expect(words(beside('1B').getAllByRole('heading'))).toEqual(['1B', 'Market rent', 'Files']);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    expect(address()).toBe('/leasing');
    expect(document.activeElement).toBe(row());
  });

  it('offers what fits how far a home is', async () => {
    const lets = (no: string, given: Leasing['openings'][number]) => {
      cleanup();
      show(`/leasing?home=${no.toLowerCase()}`, leasing([given]));
      return deeds(no);
    };
    const chosen = applicant('mia', { chosen: TODAY });
    const listing = listed();
    const apply = 'Add application';
    expect(lets('1A', toFill('1a'))).toEqual([
      ['List', 'Invite'],
      [apply, 'Write lease', 'Add tenants', 'Applications', 'Details'],
    ]);
    expect(lets('1A', toFill('1a', { listing }))).toEqual([
      ['Invite', 'Write lease'],
      [apply, 'Add tenants', 'Applications', 'Details'],
    ]);
    expect(lets('1A', toFill('1a', { applicants: [mia] }))).toEqual([
      ['Invite'],
      [apply, 'List', 'Write lease', 'Add tenants', 'Applications', 'Details'],
    ]);
    expect(lets('1A', toFill('1a', { listing, applicants: [mia] }))[1]).toEqual([
      ...[apply, 'Write lease', 'Add tenants', 'Applications', 'Details'],
    ]);
    expect(lets('1A', toFill('1a', { applicants: [chosen] }))).toEqual([
      ['Write lease'],
      ['Invite', apply, 'List', 'Add tenants', 'Applications', 'Details'],
    ]);
    expect(lets('1A', toFill('1a', { paper: paper() }))).toEqual([
      ['Open lease'],
      ['Add tenants', 'Details'],
    ]);
    // Its form is there at once.
    expect(lets('2A', toRenew('2a'))).toEqual([
      ['Send offer'],
      ['Write lease', 'Moving out', 'Details'],
    ]);
    expect(lets('2A', toRenew('2a', { offer: offer() }))).toEqual([
      ['Agreed', 'Declined'],
      ['Remind', 'Change offer', 'Withdraw offer', 'Write lease', 'Moving out', 'Details'],
    ]);
    expect(lets('2A', toRenew('2a', { offer: offer({ reminded: TODAY }) }))[1]).toEqual([
      ...['Change offer', 'Withdraw offer', 'Write lease', 'Moving out', 'Details'],
    ]);
    const answered = (answer: 'agreed' | 'declined') => offer({ answer, answered: TODAY });
    expect(lets('2A', toRenew('2a', { offer: answered('agreed') }))).toEqual([
      ['Write lease'],
      ['Change offer', 'Declined', 'Undo answer', 'Withdraw offer', 'Moving out', 'Details'],
    ]);
    expect(lets('2A', toRenew('2a', { offer: answered('declined') }))).toEqual([
      ['Offer again', 'Moving out'],
      ['Agreed', 'Undo answer', 'Withdraw offer', 'Write lease', 'Details'],
    ]);
    const more = (state: 'draft' | 'sent', given: ReturnType<typeof offer> | null) =>
      lets('2A', toRenew('2a', { paper: paper({ state }), offer: given }));
    const open = [['Open lease'], ['Moving out', 'Details']];
    expect(more('draft', null)).toEqual(open);
    expect(more('draft', offer())[1]).toEqual(['Withdraw offer', 'Moving out', 'Details']);
    // They have the lease itself in front of them by then.
    expect(more('sent', offer())).toEqual(open);
  });
});

describe('the applicants of a home', () => {
  it('stand side by side, and what falls short of the rules is said', () => {
    show('/leasing?home=1a');
    expect(cells('1A')).toEqual([
      ['', 'Mia Lee', 'Bo Lee'],
      ['Income', '4× rent', '2.2× rent, outside your rules'],
      ['Credit', '742', '–'],
      ['Background', 'Clear', '–'],
      ['Evictions', 'Clear', '–'],
      ['Moves in', 'Jan 15', 'Jan 15'],
      ['Applied', 'Dec 20', 'Dec 20'],
      ['', 'Choose', 'Report'],
      ['', 'Decline', 'Decline'],
    ]);
    expect(beside('1A').getByRole('link', { name: 'Bo Lee' }).getAttribute('href')).toBe(
      '/applications?propertyId=maple&unitId=1a&applicant=bo',
    );
    expect(beside('1A').getByRole('link', { name: 'Last lease' }).getAttribute('href')).toBe(
      '/leases/old',
    );
  });

  it('are chosen, and unchosen, with one press', async () => {
    show('/leasing?home=1a');
    mocks.choose.mockResolvedValue({ saved: true });
    const chosen = { ...mia, chosen: TODAY };
    const pair = { ...applicant('ben', { chosen: TODAY, incomeCents: 185_000 }) };
    mocks.load.mockResolvedValue(leasing([toFill('1a', { applicants: [chosen, pair, bo] })]));
    await pressButton('Choose: Mia Lee');
    await waitFor(() => expect(cells('1A').at(-2)).toEqual(['', 'Chosen', 'Chosen', 'Report']));
    // Whoever is chosen isn’t turned down in the same breath.
    expect(cells('1A').at(-1)).toEqual(['', '', '', 'Decline']);
    expect(sent(mocks.choose)).toEqual(['mia', true]);
    expect(mocks.load).toHaveBeenLastCalledWith('1a');
    expect(beside('1A').getByText('Together').parentElement!.textContent).toBe('Together5× rent');
    expect(rows('To fill')).toEqual(['1AMaple CourtMia Lee +1 | Chosen · Today | Write lease']);
    await pressButton('Chosen: Mia Lee');
    expect(sent(mocks.choose)).toEqual(['mia', false]);
  });

  it('shows how it stands now when somebody else was quicker', async () => {
    show('/leasing?home=1a');
    mocks.choose.mockResolvedValue({ problems: {}, message: 'Application not found.' });
    mocks.load.mockResolvedValue(leasing([toFill('1a', { applicants: [bo] })]));
    await pressButton('Choose: Mia Lee');
    expect((await screen.findByRole('alert')).textContent).toContain('Application not found.');
    await waitFor(() => expect(cells('1A')[0]).toEqual(['', 'Bo Lee']));
  });

  it('get their report from the provider, where it can be ordered', async () => {
    show(
      '/leasing?home=1a',
      leasing([toFill('1a', { applicants: [{ ...bo, stage: 'ready-to-screen', screens: true }] })]),
    );
    mocks.screen.mockResolvedValue({ saved: true });
    await pressButton('Screen: Bo Lee');
    expect(sent(mocks.screen)).toEqual(['bo']);
    expect(await screen.findByText('Report ordered')).toBeTruthy();
  });

  it('have a report from elsewhere written down, once they agreed to it', async () => {
    show('/leasing?home=1a');
    await pressButton('Add report: Bo Lee');
    const field = (name: string) => beside('1A').getByLabelText<HTMLInputElement>(name);
    expect(field('Monthly income').value).toBe('4,100');
    expect(field('Report date').value).toBe(TODAY);
    await userEvent.type(field('Credit score'), '688');
    await userEvent.selectOptions(field('Background'), 'Clear');
    mocks.report.mockResolvedValueOnce({ problems: { agreed: 'They have to agree to it first.' } });
    await pressButton('Save report');
    const agreed = await beside('1A').findByRole('checkbox', {
      name: 'Bo Lee agreed to a screening report',
    });
    await waitFor(() => expect(document.activeElement).toBe(agreed));
    await userEvent.click(agreed);
    mocks.report.mockResolvedValueOnce({ saved: true });
    await pressButton('Save report');
    expect(await screen.findByText('Report saved')).toBeTruthy();
    expect(sent(mocks.report)).toEqual([
      'bo',
      {
        ...{ income: '4,100', credit: '688', background: 'clear', evictions: '' },
        ...{ madeOn: TODAY, agreed: 'on' },
      },
    ]);
    // The form is gone, and the buttons are back.
    expect(beside('1A').queryByRole('button', { name: 'Save report' })).toBeNull();
    expect(beside('1A').getByRole('button', { name: 'Invite' })).toBeTruthy();
  });

  it('can be written down by whoever took their application', async () => {
    show('/leasing?home=1a');
    await userEvent.click(beside('1A').getByRole('button', { name: 'Add application' }));
    const field = (name: string | RegExp) => beside('1A').getByLabelText<HTMLInputElement>(name);
    // The home is the one it was opened for.
    expect(beside('1A').queryByLabelText('Home')).toBeNull();
    expect(field('Applied').value).toBe(TODAY);
    await userEvent.type(field('Full name'), 'Ann Park');
    await userEvent.type(field(/^Note/), 'Has a cat');
    mocks.apply.mockResolvedValueOnce({ problems: { name: 'Enter the applicant’s full name.' } });
    await pressButton('Add application', box('1A').querySelector('form')!);
    await waitFor(() => expect(document.activeElement).toBe(field('Full name')));
    expect(beside('1A').getByText('Enter the applicant’s full name.')).toBeTruthy();
    mocks.apply.mockResolvedValueOnce({ saved: true, id: 'ann' });
    await pressButton('Add application', box('1A').querySelector('form')!);
    expect(await screen.findByText('Application added')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View' }).getAttribute('href')).toBe(
      '/applications?propertyId=maple&unitId=1a&applicant=ann',
    );
    expect(sent(mocks.apply)).toEqual([
      null,
      {
        ...{ home: '1a', name: 'Ann Park', email: '', phone: '', appliedOn: TODAY },
        ...{ movesIn: '', income: '', note: 'Has a cat' },
      },
    ]);
    expect(mocks.load).toHaveBeenLastCalledWith('1a');
  });

  it('are declined one by one, and leave the table', async () => {
    show('/leasing?home=1a');
    mocks.declineForm.mockResolvedValue({
      people: [declining('bo', 'income')],
      sender,
      noMail: '',
    });
    await pressButton('Decline: Bo Lee');
    expect(sent(mocks.declineForm)).toEqual([['bo']]);
    const dialog = within(await screen.findByRole('dialog', { name: 'Decline Bo Lee' }));
    mocks.decline.mockResolvedValue({ saved: true, mails: told('Bo Lee') });
    mocks.load.mockResolvedValue(leasing([toFill('1a', { applicants: [mia] })]));
    await userEvent.click(dialog.getByRole('button', { name: 'Decline and email' }));
    await waitFor(() => expect(cells('1A')[0]).toEqual(['', 'Mia Lee']));
    expect(sent(mocks.decline)).toEqual([['bo'], { reason: 'income', email: 'on' }]);
    expect(mocks.load).toHaveBeenLastCalledWith('1a');
    const toast = screen.getByText('Declined and emailed').closest('[role]')!;
    expect(
      within(toast as HTMLElement)
        .getByRole('link', { name: 'View' })
        .getAttribute('href'),
    ).toBe('/applications?propertyId=maple&unitId=1a&applicant=bo');
  });

  it('have nothing to be declined for once all of them are chosen', () => {
    const chosen = applicant('mia', { chosen: TODAY });
    show('/leasing?home=1a', leasing([toFill('1a', { applicants: [chosen] })]));
    expect(cells('1A').at(-1)).toEqual(['', 'Chosen']);
    expect(beside('1A').queryByRole('button', { name: /^Decline/ })).toBeNull();
  });

  it('are measured by rules that can be changed', async () => {
    show('/leasing?home=1a');
    await pressButton('Your rules');
    const income = beside('1A').getByLabelText<HTMLInputElement>('Lowest income');
    expect(income.value).toBe('3');
    await userEvent.clear(income);
    await userEvent.type(income, '2');
    mocks.rules.mockResolvedValue({ saved: true });
    mocks.load.mockResolvedValue({ ...all, rules: { incomeTimes: 2, credit: 700 } });
    await pressButton('Save');
    await waitFor(() => expect(cells('1A')[1]).toEqual(['Income', '4× rent', '2.2× rent']));
    expect(sent(mocks.rules)).toEqual([{ income: '2', credit: '700' }]);
  });

  it('scroll past the names of the rows when there are many', () => {
    const many = ['ann', 'bob', 'cy', 'dee'].map((id) => applicant(id));
    show('/leasing?home=1a', leasing([toFill('1a', { applicants: many })]));
    expect(beside('1A').getByRole('region', { name: 'Applicants' }).tabIndex).toBe(0);
    cleanup();
    show('/leasing?home=1a', leasing([toFill('1a', { applicants: many.slice(1) })]));
    expect(beside('1A').queryByRole('region', { name: 'Applicants' })).toBeNull();
  });
});

describe('those who were not chosen', () => {
  const people = [
    { id: 'bo', name: 'Bo Lee' },
    { id: 'cy', name: 'Cy Lee' },
  ];
  /** Mia's lease is signed, and these still wait for an answer. */
  const taken = (waiting: typeof people, from = '2027-01-15') =>
    leasing([
      toFill('1a', {
        paper: paper({ state: 'signed', who: 'Mia Lee', from }),
        home: vacant('1a', {
          leftOver: waiting.length ? { people: waiting, since: '2026-12-22' } : null,
        }),
      }),
    ]);

  it('are declined together, from the list', async () => {
    show('/leasing', taken(people));
    expect(rows('To fill')).toEqual(['1AMaple CourtMia Lee | Moving in · Jan 15 | Decline']);
    await pressButton('Decline: Maple Court 1A');
    expect(address()).toBe('/leasing?home=1a');
    // Opened, nothing is asked yet.
    expect(mocks.declineForm).not.toHaveBeenCalled();
    expect(part('Not chosen', '1A')).toEqual(['Bo LeeDecline', 'Cy LeeDecline']);
    expect(beside('1A').getByRole('link', { name: 'Cy Lee' }).getAttribute('href')).toBe(
      '/applications?propertyId=maple&unitId=1a&applicant=cy',
    );
    mocks.declineForm.mockResolvedValue({
      ...{ people: [declining('bo', 'rented'), declining('cy', 'rented')], sender, noMail: '' },
    });
    await pressButton('Decline all');
    expect(sent(mocks.declineForm)).toEqual([['bo', 'cy']]);
    const dialog = within(await screen.findByRole('dialog', { name: 'Decline 2 applicants' }));
    mocks.decline.mockResolvedValue({ saved: true, mails: told('Bo Lee', 'Cy Lee') });
    mocks.load.mockResolvedValue(taken([]));
    await userEvent.click(dialog.getByRole('button', { name: 'Decline and email' }));
    await waitFor(() =>
      expect(beside('1A').queryByRole('heading', { name: 'Not chosen' })).toBeNull(),
    );
    expect(sent(mocks.decline)).toEqual([['bo', 'cy'], { reason: 'rented', email: 'on' }]);
    expect(rows('To fill')).toEqual(['1AMaple CourtMia Lee | Moving in · Jan 15 | ']);
    expect(await screen.findByText('Declined and emailed')).toBeTruthy();
  });

  it('are declined one at a time as well', async () => {
    show('/leasing?home=1a', taken(people));
    mocks.declineForm.mockResolvedValue({
      people: [declining('cy', 'rented')],
      sender,
      noMail: '',
    });
    await pressButton('Decline: Cy Lee');
    expect(sent(mocks.declineForm)).toEqual([['cy']]);
    expect(await screen.findByRole('dialog', { name: 'Decline Cy Lee' })).toBeTruthy();
    cleanup();
    // Of one there is no "all".
    show('/leasing?home=1a', taken(people.slice(0, 1)));
    expect(beside('1A').queryByRole('button', { name: 'Decline all' })).toBeNull();
    expect(beside('1A').getByRole('button', { name: 'Decline: Bo Lee' })).toBeTruthy();
  });

  it('stay there after somebody else has moved in', () => {
    show('/leasing?home=1a', taken(people, '2026-12-15'));
    expect(rows('To fill')).toEqual(['1AMaple CourtMia Lee | Moving in · Dec 15 | Decline']);
    expect(beside('1A').getByText('Moved in').parentElement!.textContent).toBe('Moved inDec 15');
    expect(part('Not chosen', '1A')).toHaveLength(2);
  });
});

describe('inviting somebody', () => {
  it('sends one email, however often it is pressed', async () => {
    show('/leasing?home=1b');
    await userEvent.click(beside('1B').getByRole('button', { name: 'Invite' }));
    const name = beside('1B').getByLabelText('Full name');
    mocks.invite.mockResolvedValueOnce({ problems: { email: 'Enter an email address.' } });
    await userEvent.type(name, 'Priya Raman');
    await pressButton('Send invitation');
    const email = beside('1B').getByLabelText('Email');
    await waitFor(() => expect(document.activeElement).toBe(email));
    await userEvent.type(email, 'priya@example.com');
    mocks.invite.mockResolvedValueOnce({ saved: true, id: 'inv', mail: 'test' });
    const invited = [invitedAs('inv', { name: 'Priya Raman', state: 'unsent' })];
    mocks.load.mockResolvedValue(leasing([toFill('1b', { invited })]));
    await pressButton('Send invitation');
    const toast = (await screen.findByText('Invitation recorded, not sent')).closest('[role]')!;
    expect(
      within(toast as HTMLElement)
        .getByRole('link')
        .getAttribute('href'),
    ).toBe('/applications/invitations/inv');
    const [first, second] = mocks.invite.mock.calls;
    expect(first.slice(0, 2)).toEqual(second.slice(0, 2));
    expect(sent(mocks.invite)[2]).toEqual({ name: 'Priya Raman', email: 'priya@example.com' });
    await waitFor(() => expect(part('Invited', '1B')).toEqual(['Priya RamanNot sent']));
  });

  it('shows how far each of them is', () => {
    const invited = [
      invitedAs('ada', { sent: '2026-10-19' }),
      invitedAs('ben', { asked: true, sent: '2026-10-18' }),
      invitedAs('cleo', { state: 'unsent', sent: null }),
      invitedAs('dan', { state: 'failed' }),
      invitedAs('eve', { state: 'unknown' }),
      invitedAs('finn', { state: 'expired' }),
    ];
    show('/leasing?home=1b', leasing([toFill('1b', { invited })]));
    expect(part('Invited', '1B')).toEqual([
      ...['Ada LeeSent Oct 19', 'Ben LeeFrom listing Oct 18', 'Cleo LeeNot sent'],
      ...['Dan LeeEmail failed', 'Eve LeeEmail unconfirmed', 'Finn LeeExpired'],
    ]);
  });

  it('says why it can’t be done', async () => {
    show('/leasing?home=1b', { ...all, noInvites: 'Links to apply aren’t set up on this server.' });
    await userEvent.click(beside('1B').getByRole('button', { name: 'Invite' }));
    expect(beside('1B').getByText('Links to apply aren’t set up on this server.')).toBeTruthy();
    expect(beside('1B').queryByRole('textbox')).toBeNull();
    await userEvent.click(beside('1B').getByRole('button', { name: 'Back' }));
    expect(beside('1B').getByRole('button', { name: 'Invite' })).toBeTruthy();
  });
});

describe('writing the lease of whoever was chosen', () => {
  it('asks when somebody in the contacts has the same email address', async () => {
    const given = leasing([
      toFill('1a', { applicants: [applicant('mia', { chosen: TODAY }), bo] }),
    ]);
    show('/leasing', given);
    const tenant = { id: 't9', name: 'Mia Lee-Park', email: 'mia@example.com', phone: null };
    mocks.write.mockResolvedValueOnce({ ask: { application: 'mia', name: 'Mia Lee', tenant } });
    await pressButton('Write lease: Maple Court 1A');
    expect(sent(mocks.write)).toEqual(['1a', {}]);
    expect(
      await beside('1A').findByRole('heading', { name: 'Is Mia Lee this tenant?' }),
    ).toBeTruthy();
    expect(beside('1A').getByRole('link', { name: 'Mia Lee-Park' }).getAttribute('href')).toBe(
      '/tenants/t9',
    );
    mocks.write.mockResolvedValueOnce({ problems: {}, message: 'Nobody is chosen any more.' });
    await pressButton('Yes, same person');
    expect(sent(mocks.write)).toEqual(['1a', { mia: 't9' }]);
    expect((await screen.findByRole('alert')).textContent).toContain('Nobody is chosen any more.');
  });
});

describe('a new lease for those who live there', () => {
  it('is offered with a rent that stands against the market as it is typed', async () => {
    show();
    await pressButton('Offer: Maple Court 2A');
    const panel = beside('2A');
    const rent = panel.getByLabelText<HTMLInputElement>('New rent');
    expect(rent.value).toBe('1,850');
    expect(panel.getByLabelText<HTMLInputElement>('Until').value).toBe('2028-01-31');
    const market = await panel.findByRole('link', { name: '9 homes nearby' });
    expect(market.getAttribute('href')).toBe('/rent-comps?unit=2a');
    const price = () => panel.getByText('This home:').parentElement!.textContent;
    expect(price()).toBe('This home: $1,850');
    await userEvent.clear(rent);
    expect(panel.queryByText('This home:')).toBeNull();
    await userEvent.type(rent, '1,895');
    expect(price()).toBe('This home: $1,895');

    mocks.offer.mockResolvedValueOnce({ problems: { until: 'Choose a day after Feb 1, 2027.' } });
    await pressButton('Send offer');
    expect(await panel.findByText('Choose a day after Feb 1, 2027.')).toBeTruthy();
    mocks.offer.mockResolvedValueOnce({
      saved: true,
      mails: { sent: ['Alex Rivera'], test: false, problems: [] },
    });
    mocks.load.mockResolvedValue(
      leasing([toRenew('2a', { offer: offer({ rentCents: 189_500, sent: TODAY }) })]),
    );
    await pressButton('Send offer');
    expect(await screen.findByText('Offer sent')).toBeTruthy();
    const terms = { rent: '1,895', until: '2028-01-31' };
    expect(sent(mocks.offer)).toEqual(['l-2a', { ...terms, email: 'on' }]);
    await waitFor(() =>
      expect(part('Offer', '2A')).toEqual(['New rent$1,895', 'UntilJan 31, 2028']),
    );
    expect(beside('2A').getByText('Sent Dec 24')).toBeTruthy();
  });

  it('stands when its email did not go out, and says who got none', async () => {
    show('/leasing?home=2a');
    mocks.offer.mockResolvedValue({
      saved: true,
      mails: { sent: [], test: false, problems: ['Alex Rivera has no email address.'] },
    });
    await pressButton('Send offer');
    expect(await screen.findByText('Offer saved, not sent')).toBeTruthy();
    expect(screen.getByText('Alex Rivera has no email address.')).toBeTruthy();
  });

  it('is only written down when it was made in person', async () => {
    show('/leasing?home=2a');
    const tick = beside('2A').getByRole<HTMLInputElement>('checkbox', {
      name: 'Email Alex Rivera',
    });
    expect(tick.checked).toBe(true);
    await userEvent.click(tick);
    mocks.offer.mockResolvedValue({ saved: true, mails: told() });
    await pressButton('Save offer');
    await screen.findByText('Offer saved');
    expect(sent(mocks.offer)).toEqual(['l-2a', { rent: '1,850', until: '2028-01-31' }]);
  });

  it('is reminded of from the list, once a day', async () => {
    show();
    mocks.remind.mockResolvedValue({
      saved: true,
      mails: { sent: ['Alex Rivera'], test: true, problems: [] },
    });
    mocks.load.mockResolvedValue(leasing([toRenew('2b', { offer: offer({ reminded: TODAY }) })]));
    await pressButton('Remind: Maple Court 2B');
    expect(await screen.findByText('Reminder recorded, not sent')).toBeTruthy();
    expect(sent(mocks.remind)).toEqual(['o1']);
    await waitFor(() =>
      expect(rows('To renew')).toEqual(['2BMaple CourtAlex Rivera | Offered · Tuesday | Reminded']),
    );
    // Nothing was opened for that.
    expect(address()).toBe('/leasing');
  });

  it('is answered for the tenants, and changed after they said no', async () => {
    show('/leasing?home=2b');
    mocks.answer.mockResolvedValue({ saved: true });
    const no = offer({ answer: 'declined', answered: TODAY });
    mocks.load.mockResolvedValue(leasing([toRenew('2b', { offer: no })]));
    await userEvent.click(beside('2B').getByRole('button', { name: 'Declined' }));
    expect(sent(mocks.answer)).toEqual(['o1', 'declined', null]);
    await userEvent.click(await beside('2B').findByRole('button', { name: 'Offer again' }));
    // As it was offered before.
    expect(beside('2B').getByLabelText<HTMLInputElement>('New rent').value).toBe('1,880');
    expect(beside('2B').getByLabelText<HTMLInputElement>('Until').value).toBe('2028-01-31');
    // Each time the button is gone, so the keyboard goes on from the top of the panel.
    await waitFor(() => expect(document.activeElement).toBe(box('2B').firstElementChild));
    await userEvent.click(beside('2B').getByRole('button', { name: 'Cancel' }));
    expect(beside('2B').getByRole('button', { name: 'Offer again' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(box('2B').firstElementChild));
  });

  /** Picks something from the panel's menu. */
  const pick = async (name: string) => {
    await userEvent.click(box('2B').querySelector('summary')!);
    await userEvent.click(beside('2B').getByRole('button', { name }));
  };
  const agreed = offer({ answer: 'agreed', answered: '2026-12-23' });

  it('has its answer put right, or taken back', async () => {
    show('/leasing?home=2b', leasing([toRenew('2b', { offer: agreed })]));
    mocks.answer.mockResolvedValue({ saved: true });
    const no = { answer: 'declined', answered: TODAY } as const;
    mocks.load.mockResolvedValueOnce(leasing([toRenew('2b', { offer: offer(no) })]));
    await pick('Declined');
    await beside('2B').findByRole('button', { name: 'Offer again' });
    mocks.load.mockResolvedValueOnce(leasing([toRenew('2b', { offer: offer() })]));
    await pick('Undo answer');
    await beside('2B').findByRole('button', { name: 'Agreed' });
    expect(mocks.answer.mock.calls).toEqual([
      ['o1', 'declined', 'agreed'],
      ['o1', null, 'declined'],
    ]);

    // They were quicker.
    mocks.answer.mockResolvedValue({ problems: {}, message: 'Their answer has changed.' });
    mocks.load.mockResolvedValueOnce(leasing([toRenew('2b', { offer: agreed })]));
    await userEvent.click(beside('2B').getByRole('button', { name: 'Declined' }));
    await screen.findByText('Their answer has changed.');
    await beside('2B').findByRole('link', { name: 'Write lease' });
    // The button is gone, so the keyboard goes on from the top of the panel.
    await waitFor(() => expect(document.activeElement).toBe(box('2B').firstElementChild));
  });

  it('is withdrawn, and they are told if the manager wants it', async () => {
    show('/leasing?home=2b', leasing([toRenew('2b', { offer: agreed })]));
    const ask = () => screen.findByRole('dialog', { name: 'Withdraw the offer?' });
    await pick('Withdraw offer');
    let dialog = within(await ask());
    expect(dialog.getByText('They agreed Dec 23.')).toBeTruthy();
    const tick = () =>
      dialog.getByRole<HTMLInputElement>('checkbox', { name: 'Email Alex Rivera' });
    expect(tick().checked).toBe(true);
    mocks.withdraw.mockRejectedValueOnce(new Error('offline'));
    await userEvent.click(dialog.getByRole('button', { name: 'Withdraw offer' }));
    await dialog.findByText('The offer could not be withdrawn. Try again.');
    expect(sent(mocks.withdraw)).toEqual(['o1', 'agreed', { email: 'on' }]);
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(box('2B').querySelector('summary'));

    await pick('Withdraw offer');
    dialog = within(await ask());
    await userEvent.click(tick());
    mocks.withdraw.mockResolvedValueOnce({ saved: true, mails: told() });
    mocks.load.mockResolvedValue(leasing([toRenew('2b')]));
    await userEvent.click(dialog.getByRole('button', { name: 'Withdraw offer' }));
    await screen.findByText('Offer withdrawn');
    expect(sent(mocks.withdraw)).toEqual(['o1', 'agreed', {}]);
    // The next one can be written at once.
    const rent = await beside('2B').findByLabelText<HTMLInputElement>('New rent');
    await waitFor(() => expect(document.activeElement).toBe(box('2B').firstElementChild));
    expect(rent.value).toBe('1,880');
  });

  it.each([
    [{ ...told('Alex Rivera'), test: true }, 'Offer withdrawn, email not sent'],
    [told('Alex Rivera'), 'Offer withdrawn, email sent'],
    [{ ...told(), problems: ['Email isn’t set up.'] }, 'Email isn’t set up.'],
  ])('says who was told that it is withdrawn (%#)', async (mails, words) => {
    show('/leasing?home=2b', leasing([toRenew('2b', { offer: offer() })]));
    await pick('Withdraw offer');
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.queryByText(/They agreed/)).toBeNull();
    mocks.withdraw.mockResolvedValueOnce({ saved: true, mails });
    mocks.load.mockResolvedValue(leasing([toRenew('2b')]));
    await userEvent.click(dialog.getByRole('button', { name: 'Withdraw offer' }));
    await screen.findByText(words);
    expect(sent(mocks.withdraw)).toEqual(['o1', null, { email: 'on' }]);
    // The menu stands elsewhere now.
    await waitFor(() => expect(document.activeElement).toBe(box('2B').firstElementChild));
  });

  it('says nothing to those who declined it, unless it is asked to', async () => {
    const no = offer({ answer: 'declined', answered: TODAY });
    show('/leasing?home=2b', leasing([toRenew('2b', { offer: no })]));
    await pick('Withdraw offer');
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole<HTMLInputElement>('checkbox').checked).toBe(false);
  });

  it('still counts while the next lease is a draft', () => {
    const drafted = (given: ReturnType<typeof offer>, state: 'draft' | 'sent' = 'draft') => {
      cleanup();
      show('/leasing?home=2a', leasing([toRenew('2a', { paper: paper({ state }), offer: given })]));
      return beside('2A').queryByRole('heading', { name: 'Offer' })?.parentElement!.textContent;
    };
    expect(drafted(offer({ answer: 'declined', answered: TODAY }))).toBe('OfferDeclined Dec 24');
    expect(drafted(offer())).toBe('OfferSent Dec 22');
    // Its terms are those of the draft.
    expect(drafted(agreed)).toBeUndefined();
    expect(drafted(offer(), 'sent')).toBeUndefined();
  });

  it('shows who lives there, and the lease that comes next', () => {
    const next = paper({ state: 'sent', signed: 1, of: 2, who: 'Alex Rivera' });
    show('/leasing?home=2a', leasing([toRenew('2a', { paper: next })]));
    expect(words(box('2A').querySelectorAll('section'))[0]).toBe(
      'TenantAlex RiveraRent now$1,850Paid on time5 of 6 months',
    );
    expect(part('New lease', '2A')).toEqual([
      'StartsFeb 1, 2027',
      'UntilJan 31, 2028',
      'Rent$1,880',
      'Signed1 of 2',
    ]);
  });
});

it('asks for the home that is open as well, whatever happens to its lease', async () => {
  show('/leasing?home=2b');
  mocks.answer.mockResolvedValue({ saved: true });
  await userEvent.click(beside('2B').getByRole('button', { name: 'Agreed' }));
  await waitFor(() => expect(mocks.load).toHaveBeenLastCalledWith('2b'));
  await userEvent.click(beside('2B').getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(address()).toBe('/leasing'));
  mocks.remind.mockResolvedValue({ saved: true, mails: { sent: [], test: false, problems: [] } });
  await pressButton('Remind: Maple Court 2B');
  await waitFor(() => expect(mocks.load).toHaveBeenLastCalledWith(''));
});
