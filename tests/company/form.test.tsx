// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), logo: vi.fn(), post: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/components/company/logo-file', () => ({ logoFrom: mocks.logo }));
import { CompanyForm } from '@/components/company/CompanyForm';
import { ToastProvider } from '@/components/ui';
import type { Company } from '@/lib/company/core';
import { pressButton } from '../press';
import { company } from '../support/company';

const wide = { href: '/logo/one.png?v=1', width: 600, height: 100 };
const harbor = company('Harbor Homes', {
  address: '9 Cedar Row\nAustin, TX 78702',
  phone: '(512) 555-0188',
  email: 'office@harbor.example',
});
/** What the browser makes of a picture that is chosen. */
const chosen = { href: 'blob:chosen', width: 240, height: 240, file: new Blob(['a picture']) };
const picture = new File(['a photo'], 'logo.jpg', { type: 'image/jpeg' });

const show = (given: Company = harbor) =>
  render(
    <ToastProvider>
      <CompanyForm company={given} ownName="Jordan Mills" />
    </ToastProvider>,
  );
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const file = () => screen.getByLabelText<HTMLInputElement>('Logo');
const button = (name: string) => screen.getByRole('button', { name });
/** The paper beside the form: its lines, and the picture on it. */
const paper = () => {
  const sheet = screen.getByRole('img', { name: 'Letterhead' });
  return {
    lines: [...sheet.querySelectorAll('b, strong, span')].map(({ textContent }) => textContent),
    logo: sheet.querySelector('img')?.getAttribute('src'),
  };
};
const tile = () => file().closest('label')!.querySelector('img')?.getAttribute('src');
const answer = (body: object) => mocks.post.mockResolvedValueOnce({ json: async () => body });
const saved = (now: Company) => answer({ saved: true, company: now });
const sent = () => {
  const [address, { method, body }] = mocks.post.mock.lastCall!;
  expect([address, method]).toEqual(['/api/company', 'POST']);
  return Object.fromEntries(body as FormData);
};
const typed = {
  ...{ name: 'Harbor Homes', address: '9 Cedar Row\nAustin, TX 78702' },
  ...{ phone: '(512) 555-0188', email: 'office@harbor.example' },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', mocks.post);
  mocks.logo.mockResolvedValue(chosen);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the company', () => {
  it('stands on its paper while it is typed', async () => {
    const user = userEvent.setup();
    show(company(''));
    expect(field('Name').placeholder).toBe('Jordan Mills');
    // Whoever has no company goes by their own name.
    expect(paper().lines).toEqual(['Jordan Mills']);
    await user.type(field('Name'), ' Harbor Homes');
    await user.type(field('Address'), '9 Cedar Row{enter}Austin');
    await user.type(field('Phone'), '512 555 0188');
    expect(paper().lines).toEqual(['Harbor Homes', '9 Cedar Row\nAustin', '512 555 0188']);
    await user.clear(field('Name'));
    expect(paper().lines[0]).toBe('Jordan Mills');
  });

  it('is saved, and says so', async () => {
    const user = userEvent.setup();
    show({ ...harbor, logo: wide });
    saved({ ...harbor, logo: wide });
    await user.click(button('Save'));
    expect(await screen.findByText('Company saved')).toBeTruthy();
    // Nothing is said about a logo that stays.
    expect(sent()).toEqual({ ...typed });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('shows what is wrong at its field, and forgets it once it is right', async () => {
    const user = userEvent.setup();
    show();
    answer({
      problems: { email: 'Enter a valid email.', logo: 'Choose a PNG or JPG.' },
      message: '',
    });
    await user.click(button('Save'));
    expect(await screen.findByText('Enter a valid email.')).toBeTruthy();
    expect(field('Email').getAttribute('aria-invalid')).toBe('true');
    expect(file().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Choose a PNG or JPG.').id).toBe(
      file().getAttribute('aria-describedby'),
    );
    expect(screen.queryByText('Company saved')).toBeNull();
    saved(harbor);
    await pressButton('Save');
    await screen.findByText('Company saved');
    expect(screen.queryByText('Enter a valid email.')).toBeNull();
    expect(file().getAttribute('aria-invalid')).toBeNull();
  });

  it('says so when it could not be saved', async () => {
    const user = userEvent.setup();
    show();
    answer({ problems: {}, message: 'You can’t change the company.' });
    await user.click(button('Save'));
    expect(within(await screen.findByRole('alert')).getByText('You can’t change the company.'));
    // Whatever was typed is still there.
    expect(field('Phone').value).toBe('(512) 555-0188');
  });
});

describe('its logo', () => {
  it('is shown at once, goes along, and is then the one that was kept', async () => {
    const user = userEvent.setup();
    show();
    expect(file().closest('label')!.textContent).toBe('Add logo');
    expect(screen.queryByRole('button', { name: 'Replace' })).toBeNull();
    await user.upload(file(), picture);
    expect(mocks.logo).toHaveBeenCalledWith(picture);
    await waitFor(() => expect(tile()).toBe(chosen.href));
    // The name goes to the other side of the paper.
    expect(paper()).toEqual({ lines: expect.arrayContaining(['Harbor Homes']), logo: chosen.href });
    // The same picture can be chosen a second time.
    expect(file().value).toBe('');
    saved({ ...harbor, logo: wide });
    await user.click(button('Save'));
    await waitFor(() => expect(tile()).toBe(wide.href));
    const { logo, remove } = sent();
    expect(logo).toBeInstanceOf(File);
    expect([(logo as File).name, (logo as File).size, remove]).toEqual(['logo.png', 9, undefined]);
    // From now on it stays unless somebody changes it.
    saved({ ...harbor, logo: wide });
    await user.click(button('Save'));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
    expect(sent()).toEqual({ ...typed });
  });

  it('stays as it was when another one is no use', async () => {
    const user = userEvent.setup();
    show({ ...harbor, logo: wide });
    mocks.logo.mockResolvedValue({ problem: 'This logo can’t be seen on white.' });
    await user.upload(file(), picture);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This logo can’t be seen on white.',
    );
    expect(tile()).toBe(wide.href);
    mocks.logo.mockResolvedValue(chosen);
    await user.upload(file(), picture);
    await waitFor(() => expect(tile()).toBe(chosen.href));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is no longer talked about once the rest is saved without it', async () => {
    const user = userEvent.setup();
    show();
    mocks.logo.mockResolvedValue({ problem: 'This logo can’t be seen on white.' });
    await user.upload(file(), picture);
    await screen.findByText('This logo can’t be seen on white.');
    answer({ problems: { phone: 'Enter a valid phone number.' }, message: '' });
    await user.click(button('Save'));
    await screen.findByText('Enter a valid phone number.');
    await waitFor(() => expect(document.activeElement).toBe(field('Phone')));
    expect(screen.queryByText('This logo can’t be seen on white.')).toBeNull();
    expect(file().getAttribute('aria-invalid')).toBeNull();
    expect(sent()).toEqual({ ...typed, remove: '1' });
  });

  it('can be taken away', async () => {
    const user = userEvent.setup();
    show({ ...harbor, logo: wide });
    await user.click(button('Remove'));
    expect(tile()).toBeUndefined();
    expect(paper().logo).toBeUndefined();
    // Whoever works with the keyboard is where they can add another one.
    expect(document.activeElement).toBe(file());
    saved(harbor);
    await user.click(button('Save'));
    await screen.findByText('Company saved');
    expect(sent()).toEqual({ ...typed, remove: '1' });
  });
});
