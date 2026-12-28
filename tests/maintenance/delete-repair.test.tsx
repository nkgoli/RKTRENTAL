// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ removal: vi.fn(), erase: vi.fn(), leave: vi.fn() }));
vi.mock('@/app/(manager)/maintenance/actions', () => ({
  loadRepairRemovalAction: mocks.removal,
  deleteRepairAction: mocks.erase,
}));

import { DeleteRepair } from '@/components/maintenance/DeleteRepair';
import { ToastProvider } from '@/components/ui';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

beforeEach(browserParts);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const show = (cancelled = false) =>
  render(
    <ToastProvider>
      <DeleteRepair id="r1" cancelled={cancelled} leave={mocks.leave} />
    </ToastProvider>,
  );
const question = () => screen.getByRole<HTMLDialogElement>('dialog');
/** What the question says, without its buttons. */
const asks = () => [
  question().querySelector('h2')!.textContent,
  question().querySelector('.dialog-description')!.textContent,
  ...[...question().querySelectorAll('.alert')].map(({ textContent }) => textContent),
];
const answers = () =>
  [...question().querySelectorAll('.dialog-foot button')].map(({ textContent }) => textContent);
const open = async () => {
  await pressButton('Delete repair');
  await screen.findByRole('dialog');
};
const said = async (text: string) =>
  expect((await screen.findByText(text)).closest('.toast')).toBeTruthy();

describe('a repair that was entered by mistake', () => {
  it('is deleted after a question that names what goes with it', async () => {
    mocks.removal.mockResolvedValue({ kept: null, gone: ['2 photos', '1 comment'] });
    mocks.erase.mockResolvedValue({ deleted: true });
    show();
    await open();
    expect(asks()).toEqual([
      'Delete this repair?',
      'This also deletes 2 photos and 1 comment. It can’t be undone.',
    ]);
    expect(answers()).toEqual(['Cancel', 'Delete repair']);
    await pressButton('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Delete repair');
    expect(mocks.erase).not.toHaveBeenCalled();

    await open();
    await pressButton('Delete repair', question());
    await waitFor(() => expect(mocks.leave).toHaveBeenCalledOnce());
    expect(mocks.removal.mock.calls).toEqual([['r1'], ['r1']]);
    expect(mocks.erase).toHaveBeenCalledExactlyOnceWith('r1', ['2 photos', '1 comment']);
  });

  it('is deleted alone where nothing belongs to it', async () => {
    mocks.removal.mockResolvedValue({ kept: null, gone: [] });
    show();
    await open();
    expect(asks()).toEqual(['Delete this repair?', 'This can’t be undone.']);
  });

  it('is asked about once more when something has changed meanwhile', async () => {
    const CHANGED = 'This has changed since you opened it.';
    mocks.removal.mockResolvedValue({ kept: null, gone: [] });
    mocks.erase.mockResolvedValueOnce({ removal: { kept: null, gone: ['1 comment'] } });
    mocks.erase.mockResolvedValueOnce({
      removal: { kept: 'Alex Rivera wrote on it', gone: ['2 comments'] },
    });
    show();
    await open();
    await pressButton('Delete repair', question());
    await screen.findByText(CHANGED);
    expect(asks()).toEqual([
      'Delete this repair?',
      'This also deletes 1 comment. It can’t be undone.',
      CHANGED,
    ]);
    await pressButton('Delete repair', question());
    await screen.findByText('This repair can’t be deleted');
    expect(mocks.erase.mock.calls.map(([, named]) => named)).toEqual([[], ['1 comment']]);
    expect(mocks.leave).not.toHaveBeenCalled();
    // The next time it is no news.
    await userEvent.click(screen.getByText('Close', { selector: '.dialog-foot button' }));
    await open();
    expect(asks()).toHaveLength(2);
  });

  it('says what went wrong, and where', async () => {
    mocks.removal.mockResolvedValueOnce(null);
    mocks.removal.mockRejectedValueOnce(new Error('offline'));
    mocks.removal.mockResolvedValue({ kept: null, gone: [] });
    mocks.erase.mockRejectedValueOnce(new Error('offline'));
    mocks.erase.mockResolvedValueOnce(null);
    show();
    await pressButton('Delete repair');
    await said('This repair is gone. Reload the page.');
    await pressButton('Delete repair');
    await said('The repair could not be deleted. Try again.');
    expect(screen.queryByRole('dialog')).toBeNull();
    await open();
    await pressButton('Delete repair', question());
    await waitFor(() => expect(asks()[2]).toBe('The repair could not be deleted. Try again.'));
    await pressButton('Delete repair', question());
    await waitFor(() => expect(asks().slice(2)).toEqual(['This repair is gone. Reload the page.']));
    expect(mocks.leave).not.toHaveBeenCalled();
    // Asked again, it is a new question.
    await pressButton('Cancel');
    await open();
    expect(asks()).toHaveLength(2);
  });
});

it('stays on record where a tenant has a part in it, and is cancelled instead', async () => {
  mocks.removal.mockResolvedValue({ kept: 'Alex Rivera reported it', gone: ['1 photo'] });
  show();
  await open();
  expect(asks()).toEqual([
    'This repair can’t be deleted',
    'Alex Rivera reported it, so it stays on record. Set its status to Cancelled instead.',
  ]);
  expect(answers()).toEqual(['Close']);
  await userEvent.click(screen.getByText('Close', { selector: '.dialog-foot button' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  cleanup();
  // That has been done already.
  show(true);
  await open();
  expect(asks()[1]).toBe('Alex Rivera reported it, so it stays on record.');
});
