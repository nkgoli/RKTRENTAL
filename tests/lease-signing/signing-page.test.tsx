// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SigningPage } from '@/components/lease-signing/SigningPage';
import type { SigningView } from '@/components/lease-signing/useSigning';
import { ToastProvider } from '@/components/ui';
import type { EsignEnvelope } from '@/lib/esign/types';
import type { RuleText } from '@/lib/rules/core';
import { leaseSnapshot, olderSnapshot } from './snapshots';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/app/(manager)/leases/new/actions', () => ({ prepareSigningAction: vi.fn() }));

const consentText = 'I have reviewed this agreement and consent to sign it electronically.';
const signedAt = '2035-02-03T12:00:00.000Z';
const person = (id: string, role: 'OWNER' | 'TENANT', name: string) => ({
  id,
  role,
  name,
  email: `${id}@example.test`,
  signature: null,
  signedAt: null as string | null,
});

function agreement(overrides: Partial<SigningView> = {}): SigningView {
  return {
    id: 'agreement-v1',
    provider: 'internal',
    leaseId: 'lease-one',
    version: 1,
    snapshotHash: 'a'.repeat(64),
    status: 'SENT',
    archiveStatus: 'AWAITING_SIGNATURES',
    sentAt: '2035-02-01T00:00:00.000Z',
    signedAt: null,
    archiveDocumentId: null,
    signers: [
      person('owner', 'OWNER', 'Owner Account'),
      person('tenant-one', 'TENANT', 'Tenant One'),
      person('tenant-two', 'TENANT', 'Tenant Two'),
    ],
    snapshot: olderSnapshot,
    myPartyId: 'owner',
    consentText,
    consentVersion: 'lease-esign-v1',
    ...overrides,
  };
}
const next = () => agreement({ id: 'agreement-v2', version: 2, snapshotHash: 'b'.repeat(64) });
const allSigned = (overrides: Partial<SigningView> = {}) =>
  agreement({
    status: 'SIGNED',
    signedAt,
    signers: agreement().signers.map((s) => ({ ...s, signature: s.name, signedAt })),
    ...overrides,
  });

const reply = (body: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const server = vi.fn<typeof fetch>();
beforeEach(() => {
  server.mockReset();
  vi.stubGlobal('fetch', server);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (
  initial: SigningView | null = agreement(),
  problem: string | null = null,
  rules: readonly RuleText[] = [],
) =>
  render(
    <ToastProvider>
      <SigningPage
        leaseId="lease-one"
        place="Synthetic House · Unit 2"
        back={{ href: '/sign', label: 'Leases' }}
        initial={initial}
        problem={problem}
        rules={rules}
        today="2026-12-27"
      />
    </ToastProvider>,
  );
/** The background check that runs every 15 seconds. */
const nextCheck = () => act(() => vi.advanceTimersByTimeAsync(15_000));

const form = () => screen.getByRole('form', { name: 'Sign' });
const name = () => screen.getByRole('textbox', { name: 'Full name' }) as HTMLInputElement;
const phone = () => screen.getByRole('textbox', { name: 'Phone' }) as HTMLInputElement;
const consent = () => screen.getByRole('checkbox', { name: consentText }) as HTMLInputElement;
const submit = () => screen.getByRole('button', { name: 'Sign lease' }) as HTMLButtonElement;
const signers = () =>
  within(screen.getByRole('list', { name: 'Signers' }))
    .getAllByRole('listitem')
    // Each row opens with the person's initials.
    .map((row) => row.textContent!.slice(2));
function fillIn() {
  fireEvent.change(name(), { target: { value: 'Owner Legal Name' } });
  fireEvent.change(phone(), { target: { value: '+1 (415) 555-0123' } });
  fireEvent.click(consent());
}

describe('signing a lease', () => {
  it('shows a manager who has signed, with a link to share and nothing to sign', () => {
    show(agreement({ myPartyId: null }));
    expect(screen.queryByRole('form')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Sign' })).toBeNull();
    expect(signers()).toEqual([
      'Owner AccountLandlord, for Synthetic HomesWaiting',
      'Tenant OneTenantWaiting',
      'Tenant TwoTenantWaiting',
    ]);
    expect(screen.getByRole('status').textContent).toBe('0 of 3 signed');
    expect(screen.getByRole('button', { name: 'Copy signing link' })).toBeTruthy();
    expect(server).not.toHaveBeenCalled();
  });

  it('has the house rules to read, which nobody signs', () => {
    show();
    expect(screen.queryByRole('region', { name: 'House rules' })).toBeNull();
    cleanup();
    const rule = (id: string, title: string, startsOn: string, text: string) => ({
      ...{ id, title, startsOn, text, files: [] },
    });
    show(agreement(), null, [
      rule('quiet', 'Quiet hours', '2026-06-30', 'Keep noise down from 10 PM to 7 AM.'),
      {
        ...rule('grills', 'Grills', '2027-01-17', ''),
        files: [{ id: 'map', name: 'Map.pdf', mimeType: 'application/pdf', sizeBytes: 9 }],
      },
    ]);
    const rules = within(screen.getByRole('region', { name: 'House rules' }));
    expect(rules.getByText('Since Jun 30')).toBeTruthy();
    expect(rules.getByText('From Jan 17')).toBeTruthy();
    expect(rules.getByText('Keep noise down from 10 PM to 7 AM.')).toBeTruthy();
    expect(rules.getByRole('link', { name: /Map\.pdf/ }).getAttribute('href')).toBe(
      '/api/files/map/preview',
    );
    expect(form().textContent).not.toContain('Quiet hours');
    expect(screen.getByRole('article').textContent).not.toContain('Quiet hours');
  });

  it('asks for a name, a phone and consent, and goes to the first one missing', () => {
    show();
    expect([name().value, phone().value, consent().checked]).toEqual(['', '', false]);
    fireEvent.submit(form());
    for (const control of [name(), phone(), consent()]) {
      expect(control.getAttribute('aria-invalid')).toBe('true');
      const told = control.getAttribute('aria-describedby')!;
      expect(document.getElementById(told)?.textContent).toBeTruthy();
    }
    expect(document.activeElement).toBe(name());

    fireEvent.change(name(), { target: { value: '12345' } });
    fireEvent.change(phone(), { target: { value: 'not a phone' } });
    fireEvent.click(consent());
    fireEvent.submit(form());
    expect(name().getAttribute('aria-invalid')).toBe('true');
    expect(phone().getAttribute('aria-invalid')).toBe('true');
    expect(consent().getAttribute('aria-invalid')).toBeNull();

    fireEvent.change(name(), { target: { value: 'Owner Legal Name' } });
    fireEvent.change(phone(), { target: { value: '4155550123' } });
    fireEvent.click(consent());
    fireEvent.submit(form());
    expect(phone().getAttribute('aria-invalid')).toBeNull();
    expect(screen.getByText('Check this box to sign.')).toBeTruthy();
    expect(document.activeElement).toBe(consent());
    expect(server).not.toHaveBeenCalled();
  });

  it('signs the version on screen as the account it was sent to', async () => {
    show();
    // The account's own address; it is shown and cannot be typed.
    expect(form().textContent).toContain('owner@example.test');
    expect(screen.queryByRole('textbox', { name: /email/i })).toBeNull();
    fillIn();
    // The name lands on its line as it is typed, still unsigned.
    expect(screen.getAllByText('Owner Legal Name')).toHaveLength(1);
    const view = agreement();
    const {
      snapshot: _snapshot,
      myPartyId: _party,
      consentText: _text,
      consentVersion: _version,
      ...envelope
    } = {
      ...view,
      status: 'PARTIALLY_SIGNED' as const,
      signers: view.signers.map((signer) =>
        signer.id === 'owner' ? { ...signer, signature: 'Owner Legal Name', signedAt } : signer,
      ),
    };
    void [_snapshot, _party, _text, _version];
    server.mockResolvedValueOnce(reply(envelope satisfies EsignEnvelope));
    fireEvent.submit(form());

    const done = await screen.findByText('You signed this lease.');
    await waitFor(() => expect(document.activeElement).toBe(done));
    expect(server).toHaveBeenCalledTimes(1);
    const [url, request] = server.mock.calls[0];
    expect([url, request?.method]).toEqual(['/api/leases/lease-one/signing', 'POST']);
    expect(JSON.parse(String(request?.body))).toEqual({
      agreementId: 'agreement-v1',
      snapshotHash: 'a'.repeat(64),
      fullName: 'Owner Legal Name',
      email: 'owner@example.test',
      phone: '+1 (415) 555-0123',
      consent: true,
      consentVersion: 'lease-esign-v1',
    });
    // The reply holds only who signed; the lease itself stays on screen.
    expect(screen.getByText('Tenant One and Tenant Two')).toBeTruthy();
    expect(signers()[0]).toMatch(/^Owner Account \(you\)Landlord, for Synthetic Homes.*2035/);
    expect(screen.queryByRole('form')).toBeNull();
    expect(screen.getAllByText('1 of 3 signed')).toHaveLength(1);
  });

  it('never offers to sign twice', () => {
    const [owner, ...others] = agreement().signers;
    show(
      agreement({
        status: 'PARTIALLY_SIGNED',
        signers: [{ ...owner, signature: 'Owner Legal Name', signedAt }, ...others],
      }),
    );
    expect(screen.getByText('You signed this lease.')).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Sign' })).toBeNull();
    // Not while others still have to: there is no signed copy yet.
    expect(screen.queryByRole('heading', { name: 'Files' })).toBeNull();
  });

  it('stops signing a version that was replaced and asks for consent to the new one', async () => {
    show();
    fillIn();
    server.mockResolvedValueOnce(reply({ error: 'Review the current lease before signing.' }, 409));
    fireEvent.submit(form());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Review the current lease before signing.');
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect([submit().disabled, consent().disabled, name().disabled]).toEqual([true, true, true]);
    expect(consent().checked).toBe(false);

    server.mockResolvedValueOnce(reply(next()));
    fireEvent.click(within(alert).getByRole('button', { name: 'Check again' }));
    await screen.findByText('This lease changed. Read it again before you sign.');
    expect([submit().disabled, consent().disabled, consent().checked]).toEqual([
      false,
      false,
      false,
    ]);
    // What was typed is still theirs to use.
    expect(name().value).toBe('Owner Legal Name');
    fireEvent.submit(form());
    expect(screen.getByText('Check this box to sign.')).toBeTruthy();
    expect(server).toHaveBeenCalledTimes(2);
  });

  it('takes back consent when a check in the background finds a new version', async () => {
    vi.useFakeTimers();
    show();
    fillIn();
    expect(consent().checked).toBe(true);
    // A hiccup is not worth interrupting anyone for.
    server.mockResolvedValueOnce(reply({}, 503));
    await nextCheck();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(consent().checked).toBe(true);
    server.mockResolvedValueOnce(reply(next()));
    await nextCheck();
    expect(screen.getByText('This lease changed. Read it again before you sign.')).toBeTruthy();
    expect(consent().checked).toBe(false);
    expect(server).toHaveBeenCalledTimes(2);
  });

  it('does not let a check that began earlier undo a signature', async () => {
    vi.useFakeTimers();
    show();
    fillIn();
    let answerCheck!: (value: Response) => void;
    server.mockReturnValueOnce(new Promise((resolve) => (answerCheck = resolve)));
    await nextCheck();
    server.mockResolvedValueOnce(
      reply({
        signers: agreement().signers.map((s) => (s.id === 'owner' ? { ...s, signedAt } : s)),
      }),
    );
    fireEvent.submit(form());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText('You signed this lease.')).toBeTruthy();
    await act(async () => answerCheck(reply(agreement())));
    expect(screen.getByText('You signed this lease.')).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('keeps what was typed when the connection drops, and shows what the server refuses', async () => {
    show();
    fillIn();
    server.mockRejectedValueOnce(new Error('offline'));
    fireEvent.submit(form());
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your signature could not be confirmed. Check again before retrying.',
    );
    expect([submit().disabled, name().value, consent().checked]).toEqual([
      false,
      'Owner Legal Name',
      true,
    ]);
    server.mockResolvedValueOnce(reply({ error: 'Use your legal name.', field: 'fullName' }, 400));
    fireEvent.submit(form());
    await waitFor(() => expect(name().getAttribute('aria-invalid')).toBe('true'));
  });

  it.each([
    ['PDF_PENDING', 'Preparing the signed PDF…', false],
    ['PDF_FAILED', 'The signed PDF is not ready. All signatures are saved.', true],
  ] as const)(
    'says where the signed copy is while it is %s',
    async (archiveStatus, text, retry) => {
      show(allSigned({ archiveStatus }));
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.queryByRole('link', { name: /Signed lease agreement/ })).toBeNull();
      expect(screen.queryByRole('form')).toBeNull();
      const again = screen.queryByRole('button', { name: 'Try again' });
      expect(Boolean(again)).toBe(retry);
      if (!again) return;
      server.mockResolvedValueOnce(
        reply(allSigned({ archiveStatus: 'ARCHIVED', archiveDocumentId: 'final-lease' })),
      );
      fireEvent.click(again);
      expect(await screen.findByRole('link', { name: /^Download Signed lease/ })).toBeTruthy();
    },
  );

  it('offers the signed copy, and each addendum as its own file', () => {
    show(allSigned({ archiveStatus: 'ARCHIVED', archiveDocumentId: 'final-lease' }));
    const link = (text: string) => screen.getByRole('link', { name: text }).getAttribute('href');
    expect(link('Download Signed lease agreement.pdf')).toBe('/api/files/final-lease/download');
    expect(link('Preview Signed lease agreement.pdf (opens in a new tab)')).toBe(
      '/api/files/final-lease/preview',
    );
    expect(link('Download Pet addendum.pdf')).toBe('/api/files/pet-addendum/download');
    expect(link('Download Parking addendum.txt')).toBe('/api/files/parking-addendum/download');
    // A browser cannot show every kind of file.
    expect(link('Preview Pet addendum.pdf (opens in a new tab)')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Preview Parking/ })).toBeNull();
  });

  it('says why there is nothing to sign and looks again', async () => {
    show(null, 'This lease is being updated.');
    expect(screen.getByRole('heading', { name: 'Nothing to sign right now' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('This lease is being updated.');
    server.mockResolvedValueOnce(reply(agreement({ snapshot: leaseSnapshot })));
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('form', { name: 'Sign' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'House rules' })).toBeTruthy();
    // It was never on screen before, so nothing has changed for this reader.
    expect(screen.queryByText(/This lease changed/)).toBeNull();
  });
});
