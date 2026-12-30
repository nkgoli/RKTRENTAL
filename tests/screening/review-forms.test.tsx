// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ form: vi.fn(), decline: vi.fn() }));
const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(manager)/leasing/actions', () => ({
  declineFormAction: mocks.form,
  declineAction: mocks.decline,
}));

import { DecisionForm } from '@/app/(manager)/applications/ReviewForms';
import { ToastProvider } from '@/components/ui';
import { company } from '../support/company';

const after = '/applications?propertyId=maple&applicant=app-1';
const show = (over: Partial<Parameters<typeof DecisionForm>[0]> = {}) => {
  const approve = vi.fn<(form: FormData) => Promise<void>>(async () => {});
  render(
    <ToastProvider>
      <DecisionForm approve={approve} applicationId="app-1" ready after={after} {...over} />
    </ToastProvider>,
  );
  return approve;
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the decision about an applicant', () => {
  it('approves in one press and goes back to the same list', async () => {
    const approve = show({ propertyId: 'maple', unitId: '4b' });
    await userEvent.click(button('Approve'));
    expect(Object.fromEntries(approve.mock.calls[0][0])).toEqual({
      ...{ applicationId: 'app-1', propertyId: 'maple', unitId: '4b' },
    });
    expect(mocks.form).not.toHaveBeenCalled();
  });

  it('leaves the list as it is where it wasn’t about one home', async () => {
    const approve = show();
    await userEvent.click(button('Approve'));
    expect(Object.fromEntries(approve.mock.calls[0][0])).toEqual({ applicationId: 'app-1' });
  });

  it('says what is missing for a yes. A no can be said at any time', () => {
    show({ ready: false });
    expect(button('Approve').disabled).toBe(true);
    expect(
      screen.getByRole('button', {
        ...{
          name: 'Approve',
          description: 'Approving needs a complete report and current consent.',
        },
      }),
    ).toBeTruthy();
    expect(button('Decline').disabled).toBe(false);
    cleanup();
    show();
    expect(screen.queryByText(/^Approving needs/)).toBeNull();
  });

  it('declines with a letter, then shows what became of it', async () => {
    const user = userEvent.setup();
    const approve = show();
    const letter = {
      ...{ to: 'Nina Park', home: 'Maple Court', state: 'TX', from: 'Harbor Homes' },
      ...{ reasons: ['income'], other: '', short: { incomeTimes: 3, credit: null } },
      ...{ company: null, score: null },
    };
    mocks.form.mockResolvedValue({
      people: [{ id: 'app-1', email: 'nina@example.com', letter, asks: false }],
      sender: company(),
      noMail: '',
    });
    mocks.decline.mockResolvedValue({
      ...{ saved: true, mails: { sent: ['Nina Park'], test: false, problems: [] } },
    });
    await user.click(button('Decline'));
    const dialog = within(await screen.findByRole('dialog', { name: 'Decline Nina Park' }));
    expect(mocks.form).toHaveBeenCalledWith(['app-1']);
    // Nothing is said before it is asked for a second time.
    expect(mocks.decline).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Decline and email' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(router.replace).toHaveBeenCalledWith(after, { scroll: false });
    const [ids, data] = mocks.decline.mock.calls[0];
    expect(ids).toEqual(['app-1']);
    expect((data as FormData).getAll('reason')).toEqual(['income']);
    // The letter is on this page: there is no other place to go to.
    expect(await screen.findByText('Declined and emailed')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'View' })).toBeNull();
    expect(approve).not.toHaveBeenCalled();
  });
});
