// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvitationDelivery } from '@/components/applications/InvitationForms';
import { ApplicantList } from '@/app/(manager)/applications/ApplicantList';

afterEach(cleanup);
const view = (props: Partial<ComponentProps<typeof InvitationDelivery>> = {}) =>
  render(
    <InvitationDelivery
      id="invitation"
      generation={1}
      requestKey="key"
      link="https://rental.example.test/apply/secret"
      expired={false}
      submitted={false}
      archived={false}
      tried={false}
      mails
      {...props}
    />,
  );
const buttons = () =>
  screen
    .queryAllByRole<HTMLButtonElement>('button')
    .map(({ textContent, disabled, className }) => [
      textContent,
      className.includes('btn-primary'),
      !disabled,
    ]);

describe('what a manager can still do with an invitation', () => {
  it('is to send it, once or again, and to copy its link', () => {
    view();
    expect(buttons()).toEqual([
      ['Copy link', false, true],
      ['Send email', true, true],
    ]);
    cleanup();
    view({ tried: true });
    expect(buttons().map(([name]) => name)).toEqual(['Copy link', 'Send again']);
  });

  it('is only to copy the link where no email can go out', () => {
    view({ mails: false, tried: true });
    expect(buttons()).toEqual([['Copy link', true, true]]);
  });

  it('is to renew a link that has expired', () => {
    view({ expired: true, link: undefined, tried: true });
    expect(buttons()).toEqual([['Renew link', true, true]]);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('is nothing with the invitation to an archived home', () => {
    view({ archived: true, link: undefined });
    expect(screen.getByText('This home is archived, so the invitation is closed.')).toBeTruthy();
    expect(buttons()).toEqual([]);
  });

  it('is nothing once they have applied', () => {
    expect(view({ submitted: true }).container.textContent).toBe('');
  });
});

describe('its email', () => {
  const reload = vi.fn();
  const answered = Promise.withResolvers<Response>();
  const send = vi.fn<typeof fetch>(() => answered.promise);
  beforeEach(() => {
    vi.stubGlobal('fetch', send);
    vi.stubGlobal('location', { ...window.location, reload });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is sent once for one press, and says when it could not be', async () => {
    view({ generation: 3 });
    await userEvent.click(screen.getByRole('button', { name: 'Send email' }));
    expect(buttons()).toEqual([
      ['Copy link', false, true],
      ['Sending…', true, false],
    ]);
    const [url, request] = send.mock.calls[0];
    expect(url).toBe('/api/applications/invitations/invitation');
    expect(request).toMatchObject({ method: 'POST' });
    expect(JSON.parse(request!.body as string)).toEqual({
      ...{ intent: 'send', generation: 3, requestKey: 'key' },
    });
    const error = 'Wait a minute before sending it again.';
    answered.resolve(Response.json({ error }, { status: 429 }));
    expect((await screen.findByRole('alert')).textContent).toBe(error);
    expect(buttons().at(-1)).toEqual(['Send email', true, true]);
    expect(reload).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(Response.json({ ok: true }));
    await userEvent.click(screen.getByRole('button', { name: 'Send email' }));
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledTimes(2);
  });
});

it('counts one application as one', () => {
  render(
    <ApplicantList count={1} total={1}>
      {null}
    </ApplicantList>,
  );
  expect(screen.getByText('1 application')).toBeTruthy();
});
