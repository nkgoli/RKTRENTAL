// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditTenantForm, MoveOutDialog } from '@/app/(manager)/tenants/TenantForms';
import type { LeavingDates } from '@/lib/leases/close';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});

afterEach(cleanup);

describe('tenant form feedback', () => {
  const moveOut = (left: LeavingDates | null) => {
    const action = vi.fn();
    render(
      <MoveOutDialog
        tenantName="Jamie Doe"
        unitLabel="Maple Court · Unit 4B"
        leaseId="lease"
        left={left}
        returnTo="/tenants"
        action={action}
      />,
    );
    return action;
  };
  it('requires confirmation before recording a move-out, for everyone on the lease', async () => {
    const user = userEvent.setup();
    const action = moveOut({ value: '2026-11-28', min: '2025-12-01', max: '2026-12-01' });
    await user.click(screen.getByRole('button', { name: 'Record move-out' }));
    expect(screen.getByRole('dialog', { name: 'Move Jamie Doe out?' })).toBeTruthy();
    expect(
      screen.getByText(
        'This ends the lease for everyone on it. Unpaid rent for later days comes off.',
      ),
    ).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(action).not.toHaveBeenCalled();
  });
  it('asks when they left, up to today where it is filled in', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 22, 19), toFake: ['Date'] });
    try {
      const day = () =>
        screen.getByLabelText('Moved out', { selector: 'input' }) as HTMLInputElement;
      // It is tomorrow already on the server.
      moveOut({ value: '2026-12-23', min: '2025-12-01', max: '2026-12-23' });
      expect([day().name, day().value, day().min, day().max]).toEqual([
        'left',
        '2026-12-22',
        '2025-12-01',
        '2026-12-22',
      ]);
      cleanup();
      moveOut({ value: '2026-11-28', min: '2025-12-01', max: '2026-12-23' });
      expect(day().value).toBe('2026-11-28');
      cleanup();
      // Nobody can have left before the first day.
      moveOut(null);
      expect(screen.queryByLabelText('Moved out')).toBeNull();
      expect(document.body.textContent).toContain('This ends the lease for everyone on it.');
      expect(document.body.textContent).not.toContain('Unpaid rent');
    } finally {
      vi.useRealTimers();
    }
  });
  it('keeps profile editing: prefills values and focuses the first rejected field', async () => {
    const user = userEvent.setup();
    render(
      <EditTenantForm
        tenant={{
          name: 'Demo Tenant',
          email: 'demo.tenant@example.test',
          phone: null,
          emergencyContactName: null,
          emergencyContactPhone: null,
          emergencyContactRelationship: null,
        }}
        cancelHref="/tenants/demo"
        action={async () => ({
          errors: { email: 'Enter a valid email.' },
          values: { name: 'Demo Tenant', email: 'invalid' },
        })}
      />,
    );
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveProperty(
      'value',
      'Demo Tenant',
    );
    const email = screen.getByRole('textbox', { name: 'Email' });
    await user.clear(email);
    await user.type(email, 'invalid');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: /Email/ })),
    );
    const rejected = screen.getByRole('textbox', { name: /Email/ });
    expect(rejected.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(rejected.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Enter a valid email.',
    );
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe('/tenants/demo');
  });
  it('no longer offers a standalone add-tenant form', async () => {
    const forms = await import('@/app/(manager)/tenants/TenantForms');
    const actions = await import('@/app/(manager)/tenants/actions');
    expect('AddTenantForm' in forms).toBe(false);
    expect('addTenantAction' in actions).toBe(false);
  });
});
