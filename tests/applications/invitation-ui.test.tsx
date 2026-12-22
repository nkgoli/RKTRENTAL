// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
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
      blocked={false}
      {...props}
    />,
  );
const disabled = (name: string) =>
  (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;

describe('what a manager can still do with an invitation', () => {
  it('offers the copy while an unknown outcome blocks the email', () => {
    view({ blocked: true, latestStatus: 'UNCERTAIN' });
    expect(disabled('Send invitation email')).toBe(true);
    expect(disabled('Copy link')).toBe(false);
    expect(screen.getByText(/You can still copy the link/)).toBeTruthy();
  });

  it('promises no copy once that link has expired', () => {
    view({ blocked: true, expired: true, link: undefined, latestStatus: 'UNCERTAIN' });
    expect(disabled('Renew expired link')).toBe(true);
    expect(screen.queryByText(/copy the link/)).toBeNull();
    expect(screen.getByText(/can’t be renewed. Ask your administrator/)).toBeTruthy();
  });

  it('closes the invitation of an archived property without blaming the email', () => {
    view({ archived: true, link: undefined });
    expect(screen.getByText(/This property is archived/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/outcome unknown/)).toBeNull();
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
