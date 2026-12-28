// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  load: vi.fn(),
  archive: vi.fn(),
  removal: vi.fn(),
  erase: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/components/shell/go', async (original) => ({
  ...(await original<typeof import('@/components/shell/go')>()),
  load: mocks.load,
}));
vi.mock('@/app/(manager)/properties/home-actions', () => ({
  archiveAction: mocks.archive,
  loadRemovalAction: mocks.removal,
  deletePlaceAction: mocks.erase,
}));

import { ToastProvider } from '@/components/ui';
import { PlaceActions, Restore } from '@/components/workspace/PlaceActions';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

beforeEach(() => {
  browserParts();
  mocks.archive.mockResolvedValue({ saved: true });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

type Props = Parameters<typeof PlaceActions>[0];
const page = (change: Partial<Props> = {}) => (
  <ToastProvider>
    <PlaceActions
      place={{ unitId: 'u1' }}
      noun="unit"
      name="Unit 4B"
      archived={false}
      after="/properties/p1?notice=unit-deleted"
      {...change}
    />
  </ToastProvider>
);
const button = (name: string) => screen.queryByRole('button', { name });
const question = () => screen.getByRole<HTMLDialogElement>('dialog');
/** What the question says, without its buttons. */
const asks = () => [
  question().querySelector('h2')!.textContent,
  question().querySelector('.dialog-description')!.textContent,
  ...[...question().querySelectorAll('.alert')].map(({ textContent }) => textContent),
];
const answers = () =>
  [...question().querySelectorAll('.dialog-foot button')].map(({ textContent }) => textContent);
const said = (text: string) => screen.findByText(text);
const focus = () => document.activeElement?.textContent;

describe('a unit at the end of its page', () => {
  it('is put away after a question, and brought back without one', async () => {
    const { rerender } = render(page());
    await pressButton('Archive unit');
    expect(asks()).toEqual(['Archive Unit 4B?', 'It leaves your lists until you restore it.']);
    expect(answers()).toEqual(['Cancel', 'Archive unit']);
    await pressButton('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.archive).not.toHaveBeenCalled();

    await pressButton('Archive unit');
    await pressButton('Archive unit', question());
    await said('Unit archived');
    expect(mocks.archive.mock.calls).toEqual([[{ unitId: 'u1' }, true]]);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(focus()).toBe('Archive unit');

    // The same button brings it back, so the focus is still on it.
    rerender(page({ archived: true }));
    expect(button('Archive unit')).toBeNull();
    expect(focus()).toBe('Restore unit');
    await pressButton('Restore unit');
    await said('Unit restored');
    expect(mocks.archive.mock.calls[1]).toEqual([{ unitId: 'u1' }, false]);
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });

  it('stays where it is when that can’t be, and says why', async () => {
    mocks.archive.mockResolvedValueOnce({ problems: {}, message: 'End the active lease first.' });
    mocks.archive.mockRejectedValueOnce(new Error('offline'));
    render(page());
    await pressButton('Archive unit');
    await pressButton('Archive unit', question());
    await said('End the active lease first.');
    expect(asks()[2]).toBe('End the active lease first.');
    await pressButton('Archive unit', question());
    await said('That did not work. Try again.');
    expect(asks()).toHaveLength(3);
    expect(mocks.refresh).not.toHaveBeenCalled();
    // Asked again, it is a new question.
    await pressButton('Cancel');
    await pressButton('Archive unit');
    expect(asks()).toHaveLength(2);
  });

  it('comes back with its building where that was put away', () => {
    const { rerender } = render(page({ archived: true, restorable: false }));
    expect(button('Restore unit')).toBeNull();
    expect(button('Delete unit')).toBeTruthy();
    // It can still be put away by itself.
    rerender(page({ archived: false, restorable: false }));
    expect(button('Archive unit')).toBeTruthy();
  });

  it('says where it can’t be brought back', async () => {
    mocks.archive.mockResolvedValue({ problems: {}, message: 'Unit not found' });
    render(page({ archived: true }));
    await pressButton('Restore unit');
    expect((await said('Unit not found')).closest('.toast')).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

describe('what was added by mistake', () => {
  it('is deleted after a question that names what goes with it', async () => {
    mocks.removal.mockResolvedValue({ kept: [], gone: ['3 photos', '1 file', '1 listing'] });
    mocks.erase.mockResolvedValue({ deleted: true });
    render(page());
    await pressButton('Delete unit');
    await waitFor(() =>
      expect(asks()).toEqual([
        'Delete Unit 4B?',
        'This also deletes 3 photos, 1 file, and 1 listing. It can’t be undone.',
      ]),
    );
    expect(answers()).toEqual(['Cancel', 'Delete unit']);
    expect(focus()).toBe('Cancel');
    expect(mocks.removal).toHaveBeenCalledExactlyOnceWith({ unitId: 'u1' });
    await pressButton('Cancel');
    expect(focus()).toBe('Delete unit');
    expect(mocks.erase).not.toHaveBeenCalled();

    await pressButton('Delete unit');
    await screen.findByRole('dialog');
    await pressButton('Delete unit', question());
    await waitFor(() =>
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith('/properties/p1?notice=unit-deleted'),
    );
    expect(mocks.erase).toHaveBeenCalledExactlyOnceWith({ unitId: 'u1' }, [
      '3 photos',
      '1 file',
      '1 listing',
    ]);
  });

  it('is deleted alone where nothing belongs to it', async () => {
    mocks.removal.mockResolvedValue({ kept: [], gone: [] });
    render(page());
    await pressButton('Delete unit');
    await screen.findByRole('dialog');
    expect(asks()).toEqual(['Delete Unit 4B?', 'This can’t be undone.']);
  });

  it('is put away instead where something has to stay on record', async () => {
    mocks.removal.mockResolvedValue({ kept: ['2 leases', '1 repair'], gone: ['3 photos'] });
    render(
      page({
        ...{ place: { propertyId: 'p1' }, noun: 'property', name: 'Maple Court' },
        after: '/properties?notice=property-deleted',
      }),
    );
    await pressButton('Delete property');
    await screen.findByRole('dialog');
    expect(asks()).toEqual([
      'Maple Court can’t be deleted',
      'It still has 2 leases and 1 repair. Archive it to keep them on record.',
    ]);
    expect(answers()).toEqual(['Cancel', 'Archive property']);
    await pressButton('Archive property', question());
    await said('Property archived');
    expect(mocks.archive).toHaveBeenCalledExactlyOnceWith({ propertyId: 'p1' }, true);
    expect(mocks.erase).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('only says what is in the way where it was put away already', async () => {
    mocks.removal.mockResolvedValue({ kept: ['1 lease'], gone: [] });
    render(page({ archived: true }));
    await pressButton('Delete unit');
    await screen.findByRole('dialog');
    expect(asks()).toEqual(['Unit 4B can’t be deleted', 'It still has 1 lease.']);
    expect(answers()).toEqual(['Close']);
    await userEvent.click(screen.getByText('Close', { selector: '.dialog-foot button' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is asked about once more when something has changed meanwhile', async () => {
    const CHANGED = 'This has changed since you opened it.';
    mocks.removal.mockResolvedValue({ kept: [], gone: ['1 photo'] });
    mocks.erase.mockResolvedValueOnce({ removal: { kept: [], gone: ['2 photos'] } });
    mocks.erase.mockResolvedValueOnce({ removal: { kept: ['1 lease'], gone: ['2 photos'] } });
    render(page());
    await pressButton('Delete unit');
    await screen.findByRole('dialog');
    await pressButton('Delete unit', question());
    await said(CHANGED);
    expect(asks()).toEqual([
      'Delete Unit 4B?',
      'This also deletes 2 photos. It can’t be undone.',
      CHANGED,
    ]);
    await pressButton('Delete unit', question());
    await said('Unit 4B can’t be deleted');
    expect(asks()[2]).toBe(CHANGED);
    expect(mocks.erase.mock.calls.map(([, named]) => named)).toEqual([['1 photo'], ['2 photos']]);
    expect(mocks.load).not.toHaveBeenCalled();
    // The next time it is no news.
    await pressButton('Cancel');
    await pressButton('Delete unit');
    await screen.findByRole('dialog');
    expect(asks()).toHaveLength(2);
  });

  it('says what went wrong, and where', async () => {
    mocks.removal.mockResolvedValueOnce(null);
    mocks.removal.mockRejectedValueOnce(new Error('offline'));
    mocks.removal.mockResolvedValue({ kept: [], gone: [] });
    mocks.erase.mockResolvedValueOnce({ problem: 'This was deleted already. Reload the page.' });
    mocks.erase.mockRejectedValueOnce(new Error('offline'));
    render(page());
    await pressButton('Delete unit');
    expect((await said('This unit is gone. Reload the page.')).closest('.toast')).toBeTruthy();
    await pressButton('Delete unit');
    expect((await said('That did not work. Try again.')).closest('.toast')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    await pressButton('Delete unit');
    await screen.findByRole('dialog');
    await pressButton('Delete unit', question());
    await waitFor(() => expect(asks()[2]).toBe('This was deleted already. Reload the page.'));
    await pressButton('Delete unit', question());
    await waitFor(() => expect(asks().slice(2)).toEqual(['That did not work. Try again.']));
    expect(mocks.load).not.toHaveBeenCalled();
  });
});

describe('the list of what was put away', () => {
  const list = (
    <ToastProvider>
      <div data-archived tabIndex={-1}>
        <Restore place={{ propertyId: 'p1' }} noun="property" name="Maple Court" />
      </div>
    </ToastProvider>
  );

  it('brings something back and keeps the focus, as the row goes', async () => {
    render(list);
    await pressButton('Restore Maple Court');
    await said('Property restored');
    expect(mocks.archive).toHaveBeenCalledExactlyOnceWith({ propertyId: 'p1' }, false);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(document.activeElement?.hasAttribute('data-archived')).toBe(true);
  });

  it('says why something stays there', async () => {
    mocks.archive.mockResolvedValueOnce({ problems: {}, message: 'Property not found' });
    mocks.archive.mockRejectedValueOnce(new Error('offline'));
    render(list);
    await pressButton('Restore Maple Court');
    await said('Property not found');
    expect(document.activeElement?.textContent).toBe('Restore');
    await pressButton('Restore Maple Court');
    await said('That did not work. Try again.');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
