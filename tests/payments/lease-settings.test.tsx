// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  lateFees: vi.fn(),
  online: vi.fn(),
  stop: vi.fn(),
  refresh: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/app/(manager)/payments/actions', () => ({
  setLeaseLateFeesAction: mocks.lateFees,
  setLeaseOnlineAction: mocks.online,
  stopAutopayAction: mocks.stop,
}));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => mocks.toast }));
import { LeaseSettings, StopAutopay } from '@/components/payments/LeaseSettings';
import { browserParts } from '../lease-editor/fixture';

type Settings = ComponentProps<typeof LeaseSettings>;
const alex = { id: 'alex', name: 'Alex Rivera' };
const dana = { id: 'dana', name: 'Dana Ortiz' };
const on = { on: '2027-01-01', cents: 185_000 };
const settings = (over: Partial<Settings> = {}) => (
  <LeaseSettings
    leaseId="lease-1"
    unitId="unit-1"
    tenants={[alex]}
    lateFees={{ on: true, graceDays: 5, cents: 7_500 }}
    online={{ on: true, takes: ['ach', 'card'] }}
    autopays={[]}
    onItsWay={false}
    today="2026-12-27"
    {...over}
  />
);
const LATE = 'Automatic late fees';
const ONLINE = 'Online payments';
/** What each row says, without the question that is behind its switch or button. */
const rows = () =>
  within(screen.getByRole('list', { name: 'Settings for this lease' }))
    .getAllByRole('listitem')
    .map((row) => {
      const about = row.cloneNode(true) as HTMLElement;
      about.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
      return about.textContent;
    });
/** What their pictures say in color. */
const marks = () =>
  [...document.querySelectorAll('[data-mark]')].map((tile) => tile.getAttribute('data-mark'));
const toggle = (name: string) => screen.getByRole('switch', { name });
const isOn = (name: string) => toggle(name).getAttribute('aria-checked') === 'true';
const press = (name: string, box = screen.getByRole('dialog')) =>
  userEvent.click(within(box).getByRole('button', { name }));

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
});
afterEach(cleanup);

describe('the settings of a lease', () => {
  it('say what each is about, and are only there where they can be set', () => {
    const { rerender } = render(settings());
    expect(rows()).toEqual([
      'Automatic late fees · $75 after 5 days of grace',
      'Online payments · by bank or card',
    ]);
    const show = (over: Partial<Settings>) => {
      rerender(settings(over));
      return rows();
    };
    const fee = { on: true, cents: 5_050 };
    expect(show({ lateFees: { ...fee, graceDays: 1 }, online: null })).toEqual([
      'Automatic late fees · $50.50 after 1 day of grace',
    ]);
    expect(show({ lateFees: { ...fee, graceDays: 0 }, online: null })).toEqual([
      'Automatic late fees · $50.50 the day after rent is due',
    ]);
    expect(show({ lateFees: null, online: { on: false, takes: ['ach'] } })).toEqual([
      'Online payments · by bank',
    ]);
  });

  it('say whose rent pays itself, by name where several live there', () => {
    const autopays: Settings['autopays'] = [{ person: 'alex', next: on, trouble: null }];
    const only = { lateFees: null, online: null, autopays };
    const { rerender } = render(settings(only));
    expect(rows()).toEqual(['Autopay · $1,850 on Jan 1, 2027Turn off']);
    rerender(
      settings({
        ...only,
        tenants: [alex, dana],
        autopays: [
          ...autopays,
          { person: 'dana', next: null, trouble: 'paused' },
          // They have moved out by now.
          { person: 'robin', next: null, trouble: null },
        ],
      }),
    );
    expect(rows()).toEqual([
      'Alex’s autopay · $1,850 on Jan 1, 2027Turn off',
      'Dana’s autopay · PausedTurn off',
    ]);
    expect(marks()).toEqual(['way', 'plain']);
    // Each button says whose it is.
    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Turn off Alex’s autopay', 'Turn off Dana’s autopay']);
    rerender(settings({ ...only, autopays: [{ person: 'alex', next: null, trouble: 'failed' }] }));
    expect(rows()).toEqual(['Autopay · Didn’t go throughTurn off']);
    expect(marks()).toEqual(['late']);
  });

  it('turn late fees off and on for the lease, without a question', async () => {
    mocks.lateFees.mockResolvedValue({});
    const { rerender } = render(settings());
    await userEvent.click(toggle(LATE));
    expect(mocks.lateFees).toHaveBeenCalledExactlyOnceWith('lease-1', false);
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledExactlyOnceWith(
        'Automatic late fees are off for this lease',
      ),
    );
    rerender(settings({ lateFees: { on: false, graceDays: 5, cents: 7_500 } }));
    expect(isOn(LATE)).toBe(false);
    await userEvent.click(toggle(LATE));
    expect(mocks.lateFees).toHaveBeenLastCalledWith('lease-1', true);
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenLastCalledWith(
        'Automatic late fees are on for this lease',
      ),
    );
  });

  it('stay as they were where that isn’t saved', async () => {
    mocks.lateFees.mockResolvedValueOnce({ problem: 'Lease not found.' });
    render(settings());
    await userEvent.click(toggle(LATE));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith('Lease not found.'),
    );
    await waitFor(() => expect(isOn(LATE)).toBe(true));
    mocks.lateFees.mockRejectedValueOnce(new Error('no connection'));
    await userEvent.click(toggle(LATE));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenLastCalledWith('That was not saved. Try again.'),
    );
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it('ask before nobody can pay online any more', async () => {
    mocks.online.mockResolvedValue({});
    const { rerender } = render(settings());
    const says = () => screen.getByRole('dialog').textContent;
    await userEvent.click(toggle(ONLINE));
    expect(says()).toContain('Turn off online payments for this lease?');
    expect(says()).toContain('Alex can’t pay online any more.');
    expect(says()).not.toContain('Autopay pauses.');
    expect(says()).not.toContain('on its way');
    await press('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.online).not.toHaveBeenCalled();
    expect(isOn(ONLINE)).toBe(true);

    rerender(
      settings({
        ...{ tenants: [alex, dana], onItsWay: true },
        autopays: [{ person: 'alex', next: on, trouble: null }],
      }),
    );
    await userEvent.click(toggle(ONLINE));
    expect(says()).toContain(
      'Alex and Dana can’t pay online any more. Autopay pauses. What is on its way still arrives.',
    );
    await press('Turn off');
    expect(mocks.online).toHaveBeenCalledExactlyOnceWith('lease-1', false);
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledExactlyOnceWith(
        'Online payments are off for this lease',
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Turned on, nobody loses anything.
    rerender(settings({ online: { on: false, takes: ['ach', 'card'] } }));
    await userEvent.click(toggle(ONLINE));
    expect(mocks.online).toHaveBeenLastCalledWith('lease-1', true);
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenLastCalledWith('Online payments are on for this lease'),
    );
  });
});

describe('turning off a tenant’s autopay', () => {
  const button = () => screen.getByRole('button', { name: 'Turn off Dana’s autopay' });

  it('says first what comes of it, and shows the page anew', async () => {
    mocks.stop.mockResolvedValue({ saved: true });
    render(<StopAutopay tenant={dana} unitId="unit-1" onItsWay={false} />);
    await userEvent.click(button());
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Turn off Dana’s autopay?');
    expect(dialog.textContent).toContain('Dana gets an email. Only Dana can turn it on again.');
    expect(dialog.textContent).not.toContain('on its way');
    expect(mocks.stop).not.toHaveBeenCalled();
    await press('Turn off');
    expect(mocks.stop).toHaveBeenCalledExactlyOnceWith('dana', 'unit-1');
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledExactlyOnceWith('Autopay turned off'),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says that money on its way still arrives, and when it didn’t work', async () => {
    mocks.stop.mockRejectedValue(new Error('no connection'));
    render(<StopAutopay tenant={dana} unitId="unit-1" onItsWay variant="text" />);
    await userEvent.click(button());
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain(
      'Only Dana can turn it on again. What is on its way still arrives.',
    );
    await press('Turn off');
    await waitFor(() =>
      expect(within(dialog).getByRole('alert').textContent).toBe('That was not saved. Try again.'),
    );
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
