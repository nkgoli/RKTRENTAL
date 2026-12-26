// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AutoSaveSettings } from '@/app/(manager)/integrations/AutoSaveSettings';
import { ToastProvider } from '@/components/ui';

const save = vi.hoisted(() => vi.fn());
vi.mock('@/app/(manager)/integrations/actions', () => ({ saveSettingsInlineAction: save }));
beforeEach(() => { save.mockReset(); save.mockResolvedValue({ ok: true, message: 'Rent comps settings updated' }); });
afterEach(cleanup);

it('saves a selection immediately with toast feedback', async () => {
  render(<ToastProvider><AutoSaveSettings group="comps" title="Rent comps settings" description="Provider defaults.">
    <label>Refresh<select name="refresh" defaultValue="daily"><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
  </AutoSaveSettings></ToastProvider>);
  expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Refresh'), { target: { value: 'weekly' } });
  await waitFor(() => expect(screen.getByText('Rent comps settings updated')).toBeTruthy());
  expect(save.mock.calls[0][1].get('refresh')).toBe('weekly');
  expect(save.mock.calls[0][1].get('group')).toBe('comps');
});

it('keeps an actionable error visible when the save is rejected', async () => {
  save.mockResolvedValue({ ok: false, message: 'Choose a supported refresh.' });
  render(<ToastProvider><AutoSaveSettings group="comps" title="Rent comps settings" description="Provider defaults.">
    <label>Refresh<select name="refresh" defaultValue="daily"><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
  </AutoSaveSettings></ToastProvider>);
  fireEvent.change(screen.getByLabelText('Refresh'), { target: { value: 'weekly' } });
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Choose a supported refresh.'));
  expect((screen.getByLabelText('Refresh') as HTMLSelectElement).disabled).toBe(false);
});
