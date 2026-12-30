// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ form: vi.fn(), decline: vi.fn(), send: vi.fn() }));
const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(manager)/leasing/actions', () => ({
  declineFormAction: mocks.form,
  declineAction: mocks.decline,
  sendLetterAction: mocks.send,
}));

import { Declined } from '@/components/applications/Declined';
import { useDecline } from '@/components/applications/DeclineDialog';
import { ToastProvider } from '@/components/ui';
import type { Company } from '@/lib/company/core';
import type { Declining } from '@/lib/screening/decline';
import type { Letter } from '@/lib/screening/letter';
import { company as firm } from '../support/company';

const company = {
  name: 'Clearview Screening',
  address: '100 Example St, Austin, TX 78701',
  phone: '512-555-0100',
};
const letter = (over: Partial<Letter> = {}): Letter => ({
  ...{ to: 'Priya Nguyen', home: 'Maple Court · Unit 3B', state: 'TX', from: 'Harbor Homes' },
  ...{ reasons: [], other: '', short: { incomeTimes: null, credit: null } },
  ...{ company: null, score: null },
  ...over,
});
/** Somebody a landlord got the report on themselves. */
const priya = (over: Partial<Letter> = {}): Declining => ({
  ...{ id: 'priya', email: 'priya@example.com', asks: true },
  letter: letter({
    score: { points: 612, on: '2026-12-20', low: 300, high: 850, factors: [] },
    ...over,
  }),
});
const mails = { sent: ['Priya Nguyen'], test: false, problems: [] as string[] };
const harbor = firm('Harbor Homes', {
  address: '9 Cedar Row\nAustin, TX 78702',
  phone: '(512) 555-0188',
});

const reload = vi.fn();
function Applicants({ ids, linked }: { ids: string[]; linked: boolean }) {
  const { declining, decline, dialog } = useDecline({
    reload,
    letter: linked ? (id) => `/applications?applicant=${id}` : undefined,
  });
  return (
    <>
      <button disabled={declining.length > 0} onClick={() => decline(ids)}>
        Open
      </button>
      {dialog}
    </>
  );
}
/** Opens the dialog about these people. */
async function open(people: Declining[], { noMail = '', linked = false, sender = firm() } = {}) {
  mocks.form.mockResolvedValue({ people, sender, noMail });
  const user = userEvent.setup();
  render(
    <ToastProvider>
      <Applicants ids={people.map(({ id }) => id)} linked={linked} />
    </ToastProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'Open' }));
  const dialog = within(await screen.findByRole('dialog'));
  return { user, dialog, it: within(dialog.getByRole('region', { name: 'Letter' })) };
}
type Dialog = Awaited<ReturnType<typeof open>>['dialog'];
const submit = (dialog: Dialog) =>
  dialog.getByRole<HTMLButtonElement>('button', { name: /^Declin(e|e and email|ing…)$/ });
const pressed = (dialog: Dialog, name = 'Reasons') =>
  within(dialog.getByRole('group', { name }))
    .getAllByRole('button', { pressed: true })
    .map(({ textContent }) => textContent);
/** What the letter says, a line for each of its parts. */
const words = ({ dialog }: { dialog: Dialog }) =>
  [...dialog.getByRole('region', { name: 'Letter' }).querySelectorAll('h3, h4, p, li, dl > div')]
    .map((line) => [...line.children].map((one) => one.textContent).join(': ') || line.textContent)
    .slice(3);
const sent = () => {
  const [ids, data] = mocks.decline.mock.lastCall!;
  return [ids, [...(data as FormData)].map(([name, value]) => `${name}=${value}`)];
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.decline.mockResolvedValue({ saved: true, mails });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('declining an applicant', () => {
  it('begins with what the app knows and writes the letter while it is filled in', async () => {
    const at = await open([
      priya({ reasons: ['income'], short: { incomeTimes: 3, credit: null } }),
    ]);
    const { user, dialog } = at;
    expect(mocks.form).toHaveBeenCalledWith(['priya']);
    expect(dialog.getByRole('heading', { name: 'Decline Priya Nguyen' })).toBeTruthy();
    expect(pressed(dialog)).toEqual(['Income']);
    // Only what is missing is missing.
    expect(words(at)).toEqual([
      'Why',
      'Income below 3 times the rent',
      'The report',
      expect.stringMatching(/^Our decision was based/),
      expect.stringMatching(/^You can get a free copy/),
      'Company: –',
      'Address: –',
      'Phone: –',
      'Harbor Homes',
    ]);
    expect(dialog.queryByText('Credit score 612')).toBeNull();

    // In their own order, whichever is pressed first.
    await user.click(dialog.getByRole('button', { name: 'Already rented' }));
    await user.click(dialog.getByRole('button', { name: 'Credit' }));
    await user.click(dialog.getByRole('button', { name: 'Income' }));
    expect(pressed(dialog)).toEqual(['Credit', 'Already rented']);
    expect(words(at).slice(0, 3)).toEqual([
      'Why',
      'Credit history',
      'The home has already been rented',
    ]);
    await user.type(dialog.getByRole('textbox', { name: 'Company' }), company.name);
    await user.type(dialog.getByRole('textbox', { name: 'Phone' }), company.phone);
    await user.type(dialog.getByRole('textbox', { name: 'Address' }), company.address);
    // A score that was held against them is explained.
    expect(dialog.getByRole('heading', { name: 'Credit score 612' })).toBeTruthy();
    const low = dialog.getByRole('textbox', { name: 'Lowest' });
    await user.clear(low);
    await user.type(low, '350');
    await user.type(
      dialog.getByRole('textbox', { name: 'What lowered it' }),
      'Too many late payments{Enter}{Enter}Balances are high',
    );
    expect(words(at).slice(6)).toEqual([
      `Company: ${company.name}`,
      `Address: ${company.address}`,
      `Phone: ${company.phone}`,
      'Your credit score',
      'Score: 612',
      'Lowest to highest: 350 to 850',
      'Date: December 20, 2026',
      `From: ${company.name}`,
      'What lowered it most',
      'Too many late payments',
      'Balances are high',
      'Harbor Homes',
    ]);
    await user.click(submit(dialog));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual([
      ['priya'],
      [
        ...['reason=credit', 'reason=rented', 'company=on'],
        ...[`name=${company.name}`, `phone=${company.phone}`, `address=${company.address}`],
        ...['on=2026-12-20', 'low=350', 'high=850'],
        'factors=Too many late payments\n\nBalances are high',
        'email=on',
      ],
    ]);
    expect(await screen.findByText('Declined and emailed')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('can’t be done without a reason', async () => {
    const at = await open([priya()]);
    expect(submit(at.dialog).disabled).toBe(true);
    expect(words(at).slice(0, 2)).toEqual(['Why', '–']);
    await at.user.click(at.dialog.getByRole('button', { name: 'References' }));
    expect(submit(at.dialog).disabled).toBe(false);
  });

  it('takes a reason in their own words, and points out what can break the law', async () => {
    const at = await open([priya({ score: null })]);
    const { user, dialog } = at;
    expect(dialog.queryByRole('textbox', { name: /^Reason/ })).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Other' }));
    const own = dialog.getByRole('textbox', { name: /^Reason/ });
    await user.type(own, 'We want a longer lease');
    expect(words(at)[1]).toBe('We want a longer lease');
    expect(dialog.queryByText(/fair housing law/)).toBeNull();
    await user.clear(own);
    await user.type(own, 'No children');
    expect(dialog.getByText(/can break fair housing law/)).toBeTruthy();
    await user.click(submit(dialog));
    await waitFor(() => expect(mocks.decline).toHaveBeenCalled());
    expect(sent()[1]).toContain('other=No children');
    // It is theirs to say, so it isn’t kept from them.
    expect(await screen.findByText('Declined and emailed')).toBeTruthy();
  });

  it('only shows the company they named last time, and lets them change it', async () => {
    const { user, dialog } = await open([priya({ company, reasons: ['rented'] })]);
    expect(dialog.queryByRole('textbox', { name: 'Company' })).toBeNull();
    await user.click(submit(dialog));
    await waitFor(() => expect(mocks.decline).toHaveBeenCalled());
    expect(sent()[1]).toEqual([
      ...['reason=rented', 'company=on'],
      ...[`name=${company.name}`, `address=${company.address}`, `phone=${company.phone}`],
      'email=on',
    ]);
    cleanup();

    const again = await open([priya({ company, reasons: ['rented'] })]);
    await again.user.click(again.dialog.getByRole('button', { name: 'Change' }));
    const name = again.dialog.getByRole<HTMLInputElement>('textbox', { name: 'Company' });
    expect(name.value).toBe(company.name);
    await again.user.clear(name);
    await again.user.type(name, 'Harbor Reports');
    expect(words(again)).toContain('Company: Harbor Reports');
  });

  it('says nothing about a report that no company made', async () => {
    const at = await open([priya({ company, reasons: ['credit'] })]);
    const { user, dialog } = at;
    expect(words(at)).toContain('The report');
    await user.click(dialog.getByRole('checkbox', { name: 'Report by a screening company' }));
    expect(words(at)).toEqual(['Why', 'Credit history', 'Harbor Homes']);
    expect(dialog.queryByText('Credit score 612')).toBeNull();
    await user.click(submit(dialog));
    await waitFor(() => expect(mocks.decline).toHaveBeenCalled());
    expect(sent()[1]).toEqual(['reason=credit', 'email=on']);
  });

  it('doesn’t ask for what a screening partner has said already', async () => {
    const at = await open([{ ...priya({ company, reasons: ['income'] }), asks: false }]);
    expect(at.dialog.queryByRole('checkbox', { name: /screening company/ })).toBeNull();
    expect(at.dialog.queryByRole('button', { name: 'Change' })).toBeNull();
    expect(words(at)).toContain(`Company: ${company.name}`);
  });

  it('asks for nothing but a reason where nobody was screened', async () => {
    const at = await open([{ ...priya({ score: null, reasons: ['incomplete'] }), asks: false }]);
    expect(at.dialog.queryByRole('checkbox', { name: /screening company/ })).toBeNull();
    expect(words(at)).toEqual(['Why', 'Incomplete application', 'Harbor Homes']);
  });

  it('shows what is wrong where it is wrong, and keeps the rest', async () => {
    const { user, dialog } = await open([priya({ reasons: ['credit'] })]);
    mocks.decline.mockResolvedValueOnce({
      problems: {
        ...{ name: 'Enter the company’s name.', phone: 'Enter its phone number.' },
        ...{ range: 'Enter a range that 612 fits in.', factors: 'Copy this from the report.' },
      },
    });
    await user.type(dialog.getByRole('textbox', { name: 'Address' }), company.address);
    await user.click(submit(dialog));
    const name = await dialog.findByRole('textbox', { name: 'Company', description: /name/ });
    await waitFor(() => expect(document.activeElement).toBe(name));
    for (const [field, problem] of [
      ['Phone', /phone number/],
      ['Lowest', /612 fits in/],
      ['What lowered it', /Copy this/],
    ] as const)
      expect(dialog.getByRole('textbox', { name: field, description: problem })).toBeTruthy();
    expect(dialog.getByRole<HTMLInputElement>('textbox', { name: 'Address' }).value).toBe(
      company.address,
    );
    expect(reload).not.toHaveBeenCalled();
  });

  it('says so when it fails, and stays open', async () => {
    const { user, dialog } = await open([priya({ reasons: ['date'] })]);
    mocks.decline.mockRejectedValueOnce(new Error('no connection'));
    await user.click(submit(dialog));
    expect(await dialog.findByText('The decision could not be saved. Try again.')).toBeTruthy();
    // Somebody else decided in the meantime: the page behind it is brought up to date.
    mocks.decline.mockResolvedValueOnce({
      ...{ problems: {}, message: 'This application has been decided already.' },
    });
    await user.click(submit(dialog));
    expect(await dialog.findByText('This application has been decided already.')).toBeTruthy();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says why no email can go out, and declines all the same', async () => {
    const { user, dialog } = await open([priya({ reasons: ['date'] })], {
      noMail: 'Email isn’t set up.',
    });
    expect(dialog.getByText('Email isn’t set up.')).toBeTruthy();
    expect(dialog.queryByRole('checkbox', { name: /^Email/ })).toBeNull();
    mocks.decline.mockResolvedValueOnce({ saved: true, mails: { ...mails, sent: [] } });
    expect(submit(dialog).textContent).toBe('Decline');
    await user.click(submit(dialog));
    expect(await screen.findByText('Declined')).toBeTruthy();
    expect(sent()[1].some((one: string) => one.startsWith('email'))).toBe(false);
  });

  it('emails nobody who isn’t to be emailed', async () => {
    const { user, dialog } = await open([priya({ reasons: ['date'] })]);
    expect(submit(dialog).textContent).toBe('Decline and email');
    await user.click(dialog.getByRole('checkbox', { name: 'Email priya@example.com' }));
    expect(submit(dialog).textContent).toBe('Decline');
  });

  it('tells what became of the email, with the way to the letter', async () => {
    for (const [answer, said] of [
      [{ sent: ['Priya Nguyen'], test: true, problems: [] }, ['Declined, email not sent']],
      [
        { sent: [], test: false, problems: ['Priya Nguyen’s address doesn’t work.'] },
        ['Declined', 'Priya Nguyen’s address doesn’t work.'],
      ],
    ] as const) {
      const { user, dialog } = await open([priya({ reasons: ['date'] })], { linked: true });
      mocks.decline.mockResolvedValueOnce({ saved: true, mails: answer });
      await user.click(submit(dialog));
      for (const words of said) expect(await screen.findByText(words)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'View' }).getAttribute('href')).toBe(
        '/applications?applicant=priya',
      );
      cleanup();
    }
  });

  it('is left without a trace', async () => {
    const { user, dialog } = await open([priya({ reasons: ['date'] })]);
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.decline).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('doesn’t open for somebody who has been told already', async () => {
    const show = async (answer: () => Promise<unknown>, said: string) => {
      mocks.form.mockImplementationOnce(answer);
      render(
        <ToastProvider>
          <Applicants ids={['priya']} linked={false} />
        </ToastProvider>,
      );
      const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Open' });
      await userEvent.click(button);
      expect(await screen.findByText(said)).toBeTruthy();
      await waitFor(() => expect(button.disabled).toBe(false));
      expect(screen.queryByRole('dialog')).toBeNull();
      cleanup();
    };
    const already = 'This application has been decided already.';
    await show(async () => ({ problems: {}, message: already }), already);
    expect(reload).toHaveBeenCalledTimes(1);
    await show(async () => {
      throw new Error('no connection');
    }, 'That could not be done. Try again.');
  });
});

describe('declining everybody who is left over', () => {
  const people: Declining[] = [
    priya({ reasons: ['rented'] }),
    {
      ...{ id: 'ivo', email: 'ivo@example.com', asks: false },
      letter: letter({ to: 'Ivo Park', reasons: ['rented'] }),
    },
  ];

  it('gives all of them the one reason, and shows each letter', async () => {
    const at = await open(people);
    const { user, dialog } = at;
    expect(dialog.getByRole('heading', { name: 'Decline 2 applicants' })).toBeTruthy();
    expect(dialog.queryByRole('group', { name: 'Reasons' })).toBeNull();
    expect(pressed(dialog, 'Letters')).toEqual(['Priya Nguyen']);
    expect(at.it.getByText('Hello Priya Nguyen,')).toBeTruthy();
    // A score isn’t why, so there is nothing to explain.
    expect(dialog.queryByText('Credit score 612')).toBeNull();
    await user.type(dialog.getByRole('textbox', { name: 'Company' }), 'Clearview');
    expect(words(at)).toContain('Company: Clearview');
    await user.click(dialog.getByRole('button', { name: 'Ivo Park' }));
    expect(at.it.getByText('Hello Ivo Park,')).toBeTruthy();
    expect(words(at)).toEqual(['Why', 'The home has already been rented', 'Harbor Homes']);

    expect(dialog.getByRole('checkbox', { name: 'Email the letters' })).toBeTruthy();
    mocks.decline.mockResolvedValueOnce({
      ...{ saved: true, mails: { ...mails, sent: ['Priya Nguyen', 'Ivo Park'] } },
    });
    await user.click(submit(dialog));
    await waitFor(() => expect(mocks.decline).toHaveBeenCalled());
    expect(sent()).toEqual([
      ['priya', 'ivo'],
      ['reason=rented', 'company=on', 'name=Clearview', 'phone=', 'address=', 'email=on'],
    ]);
    expect(await screen.findByText('Declined and emailed')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'View' })).toBeNull();
  });

  it('says what the server says about them', async () => {
    const { user, dialog } = await open(people);
    mocks.decline.mockResolvedValueOnce({
      problems: { reasons: 'Decline them one at a time.' },
    });
    await user.click(submit(dialog));
    expect((await dialog.findByRole('alert')).textContent).toBe('Decline them one at a time.');
  });
});

describe('declining somebody who came on paper', () => {
  const ann: Declining = { ...priya(), id: 'ann', email: null, asks: false };

  it('says that they can’t be emailed', async () => {
    const { user, dialog } = await open([ann]);
    expect(dialog.getByText('No email address.')).toBeTruthy();
    expect(dialog.queryByRole('checkbox', { name: /email/i })).toBeNull();
    expect(submit(dialog).textContent).toBe('Decline');
    await user.click(dialog.getByRole('button', { name: 'Already rented' }));
    await user.click(submit(dialog));
    expect(sent()[1]).not.toContain('email=on');
  });

  it('still emails those beside them who have an address', async () => {
    const { dialog } = await open([ann, priya()]);
    expect(dialog.queryByText('No email address.')).toBeNull();
    expect(submit(dialog).textContent).toBe('Decline and email');
  });
});

describe('the letter to somebody who was declined', () => {
  const at = '2026-12-26T15:00:00.000Z';
  const show = (
    mail: Parameters<typeof Declined>[0]['mail'],
    email: string | null = 'priya@example.test',
    sender: Company = harbor,
  ) =>
    render(
      <ToastProvider>
        <Declined
          {...{ applicationId: 'priya', email, sender, mail }}
          letter={letter({ reasons: ['rented'] })}
        />
      </ToastProvider>,
    );

  it('can be read and copied', async () => {
    const user = userEvent.setup();
    show({ state: 'sent', at, id: 'm1' });
    await user.click(screen.getByRole('button', { name: 'Letter' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Letter to Priya Nguyen' }));
    expect(dialog.getByText('The home has already been rented')).toBeTruthy();
    // It went out: it isn’t sent a second time.
    expect(dialog.queryByRole('button', { name: 'Email' })).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Copy' }));
    expect(await screen.findByText('Letter copied')).toBeTruthy();
    expect(await navigator.clipboard.readText()).toMatch(
      /^Your application for Maple Court · Unit 3B\n\nHello Priya Nguyen,\n\n[^]*\n- The home has already been rented\n\nHarbor Homes\n9 Cedar Row, Austin, TX 78702\n\(512\) 555-0188$/,
    );
  });

  it('says below how to reach the company, where that is still called the same', async () => {
    const user = userEvent.setup();
    const end = () => screen.getByRole('region', { name: 'Letter' }).lastElementChild!.textContent;
    const open = () => user.click(screen.getByRole('button', { name: 'Letter' }));
    show(null);
    await open();
    expect(end()).toBe('Harbor Homes9 Cedar Row, Austin, TX 78702(512) 555-0188');
    for (const other of [
      { ...harbor, name: 'Bay Homes' },
      { ...harbor, address: null, phone: null },
    ]) {
      cleanup();
      show(null, null, other);
      await open();
      expect(end()).toBe('Harbor Homes');
    }
  });

  it('can only be copied for somebody without an email address', async () => {
    const user = userEvent.setup();
    show(null, null);
    await user.click(screen.getByRole('button', { name: 'Letter' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Letter to Priya Nguyen' }));
    expect(dialog.getByRole('button', { name: 'Copy' })).toBeTruthy();
    expect(dialog.queryByRole('button', { name: 'Email' })).toBeNull();
  });

  it('can be looked at as it was kept in a sandbox', () => {
    show({ state: 'kept', at, id: 'm1' });
    expect(
      screen.getByRole('link', { name: 'View email to Priya Nguyen' }).getAttribute('href'),
    ).toBe('/sandbox/mail/m1');
    // The dialog is there, closed.
    expect(screen.queryByText('Email')).toBeNull();
  });

  it.each([
    [null, { sent: ['Priya Nguyen'], test: false, problems: [] }, 'Letter sent'],
    [null, { sent: ['Priya Nguyen'], test: true, problems: [] }, 'Letter recorded, not sent'],
    [
      { state: 'failed' as const, at, id: 'm1', problem: 'refused' },
      { sent: [], test: false, problems: ['Email isn’t set up.'] },
      'Email isn’t set up.',
    ],
  ])('can go out later when it hasn’t yet', async (mail, answer, said) => {
    const user = userEvent.setup();
    mocks.send.mockResolvedValue({ saved: true, mails: answer });
    show(mail as Parameters<typeof show>[0]);
    if (mail) expect(screen.getByText('Email failed')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Letter' }));
    await user.click(screen.getByRole('button', { name: 'Email' }));
    expect(mocks.send).toHaveBeenCalledWith('priya');
    expect(await screen.findByText(said)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('says so when that fails', async () => {
    const user = userEvent.setup();
    show(null);
    await user.click(screen.getByRole('button', { name: 'Letter' }));
    mocks.send.mockRejectedValueOnce(new Error('no connection'));
    await user.click(screen.getByRole('button', { name: 'Email' }));
    expect(await screen.findByText('That didn’t work. Try again.')).toBeTruthy();
    mocks.send.mockResolvedValueOnce({
      ...{ problems: {}, message: 'There is no letter for this applicant.' },
    });
    await user.click(screen.getByRole('button', { name: 'Email' }));
    expect(await screen.findByText('There is no letter for this applicant.')).toBeTruthy();
  });
});
