// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoiWorkspace } from '@/components/analysis/RoiWorkspace';
import { WhatIfStatus } from '@/components/analysis/RoiWhatIf';
import { allFields, applyValues, valuesFrom } from '@/components/analysis/fields';
import { browser } from '@/components/analysis/browser';
import { PayloadSchema, calculatePayload, issues } from '@/lib/analysis';
import { ToastProvider } from '@/components/ui';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';
import { payload } from './fixture';
import { cashPayload } from './cash-fixture';
import {
  deleteRoiAnalysisAction,
  loadRoiDraftAction,
  loadSavedRoiAnalysisAction,
  saveRoiAnalysisAction,
} from '@/app/(manager)/roi-analysis/actions';
const routeQuery = vi.hoisted(() => ({ value: null as URLSearchParams | null }));
vi.mock('next/navigation', () => ({ useSearchParams: () => routeQuery.value }));
vi.mock('@/app/(manager)/roi-analysis/actions', () => ({
  loadActualReturnsAction: vi.fn(async () => ({ ok: false, code: 'NOT_FOUND' })),
  loadRoiDraftAction: vi.fn(),
  loadSavedRoiAnalysisAction: vi.fn(),
  saveRoiAnalysisAction: vi.fn(),
  deleteRoiAnalysisAction: vi.fn(),
}));
const properties = ['a', 'b'].map((id) => ({
  id,
  name: `Property ${id}`,
  street: `${id} Main`,
  city: 'Austin',
  state: 'TX',
  postalCode: '78701',
  units: [],
}));
const facts = {
  downPayment: null,
  monthlyMortgage: null,
  scheduledMonthlyRent: null,
  expenses: [],
  expenseHistoryTruncated: false,
};
const make = (id = 'a') => {
  const p = payload(id);
  p.scenarios = [];
  p.benchmarks = [];
  return p;
};
beforeEach(() => {
  vi.resetAllMocks();
  routeQuery.value = null;
  vi.mocked(loadSavedRoiAnalysisAction).mockResolvedValue({ ok: true, data: null });
  vi.mocked(loadRoiDraftAction).mockImplementation(async (id) => ({
    ok: true,
    data: { payload: make(id), missing: [], facts },
  }));
  vi.mocked(saveRoiAnalysisAction).mockImplementation(async (request) => {
    const r = request as {
      propertyId: string;
      payload: ReturnType<typeof make>;
      status: 'DRAFT' | 'READY';
      expectedRevision: number;
    };
    return {
      ok: true,
      data: {
        ...r,
        revision: r.expectedRevision + 1,
        missing: [],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    };
  });
  window.history.replaceState(null, '', '/roi-analysis');
  vi.spyOn(browser, 'assign').mockImplementation(() => {});
});
afterEach(cleanup);
async function open() {
  render(<RoiWorkspace selection={{ ok: true, data: properties }} />);
  fireEvent.click(screen.getByRole('button', { name: /Property a/ }));
  await screen.findByLabelText('Save analysis');
}
const summaryCard = () => within(screen.getByRole('region', { name: 'Baseline assumptions' }));
// Monthly is the initial basis; annual checks explicitly switch the displayed metric.
const glance = () => {
  const snapshot = within(screen.getByRole('region', { name: 'Deal Snapshot' }));
  const annual = snapshot.getByRole('button', { name: 'Annual' });
  if (annual.getAttribute('aria-pressed') !== 'true') fireEvent.click(annual);
  return within(snapshot.getByRole('button', { name: /^Cash flow/ }));
};
function toolbarButton(name: string) {
  const summary = screen.getByLabelText(
    name.startsWith('Save ') ? 'Save analysis' : 'More actions',
    { selector: 'summary' },
  );
  const menu = summary.closest('details')!;
  if (!menu.open) fireEvent.click(summary);
  return within(menu).getByRole('button', { name });
}
const href = (link: HTMLElement) => new URL(link.getAttribute('href')!, 'http://local.test');
// Analysis-level edits that remain on the dashboard: the optional tax estimate (Summary) and
// saved cases (the What if panel).
const taxBox = () => {
  fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
  const toggle = screen.getByText(/^Optional tax estimate/, { selector: 'summary' });
  if (!toggle.closest('details')!.open) fireEvent.click(toggle);
  return screen.getByLabelText('Include explicit tax assumptions') as HTMLInputElement;
};
const taxField = () => document.getElementById('options.tax.marginalTaxRate') as HTMLInputElement;
const scenarioName = () => document.getElementById('scenarios.0.name') as HTMLInputElement;
const whatIfTrigger = () => document.getElementById('roi-whatif-trigger') as HTMLButtonElement;
function openWhatIf() {
  if (whatIfTrigger().getAttribute('aria-expanded') !== 'true') fireEvent.click(whatIfTrigger());
  return within(screen.getByRole('dialog', { name: 'What if' }));
}
/** Adds a case in Compare → Saved cases, then names it, as a manager would. */
function addScenario(name: string) {
  fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add case' }));
  fireEvent.change(scenarioName(), { target: { value: name } });
}
/** Opens a saved case's editor on Compare by name. */
function showCase(name: string) {
  fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
  const editor = screen.getByRole('region', { name: 'Saved cases' });
  const summary = Array.from(editor.querySelectorAll('summary')).find((s) =>
    s.textContent?.startsWith(name),
  )!;
  if (!(summary.parentElement as HTMLDetailsElement).open) fireEvent.click(summary);
}
/** True when the workspace let an ordinary link navigate (jsdom navigation is then suppressed). */
function navigates(link: HTMLElement) {
  let prevented = true;
  const watch = (event: Event) => {
    prevented = event.defaultPrevented;
    event.preventDefault();
  };
  document.addEventListener('click', watch, { once: true });
  fireEvent.click(link);
  return !prevented;
}
describe('calculation warnings', () => {
  it('says how many there are where they are tucked away', async () => {
    const risky = make();
    risky.input.appreciationExit = { ...risky.input.appreciationExit!, annualAppreciation: 9 };
    const { warnings } = calculatePayload(risky).base;
    expect(warnings.length).toBeGreaterThan(0);
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: risky, missing: [], facts },
    });
    await open();
    const summary = screen.getByText(/^Advanced metrics/, { selector: 'summary' });
    expect(summary.textContent).toBe(
      `Advanced metrics · ${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}`,
    );
  });
});
describe('property autofill and calculation sufficiency', () => {
  it('summarizes a calculable baseline read-only and edits it through the property', async () => {
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: cashPayload('a'), missing: [], facts },
    });
    await open();
    expect(glance().getByText('$10,800')).toBeTruthy();
    const card = within(screen.getByRole('region', { name: 'Deal Snapshot' }));
    expect(card.getByText('Projected cash flow · Year 1')).toBeTruthy();
    expect(card.getByRole('button', { name: 'Annual' }).getAttribute('aria-pressed')).toBe('true');
    expect(card.getByText('/ year')).toBeTruthy();
    expect(
      within(card.getByRole('button', { name: /^Debt service coverage/ })).getByText('No debt'),
    ).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: /^Cash flow/ }));
    expect(
      within(card.getByRole('dialog', { name: 'Cash flow breakdown' })).getByText(
        'Annual cash flow',
      ),
    ).toBeTruthy();
    const annualDetails = [...document.querySelectorAll('details')].find((details) =>
      details.querySelector('[aria-label="Annual cash flow"]'),
    )!;
    fireEvent.click(annualDetails.querySelector('summary')!);
    expect(screen.getByRole('region', { name: 'Annual cash flow' })).toBeTruthy();
    expect(summaryCard().queryByText('Assumptions from property details')).toBeNull();
    expect(screen.queryByText('Revision 0')).toBeNull();
    expect(summaryCard().queryByRole('definition')).toBeNull();
    // No inline baseline editor remains on the dashboard.
    expect(document.getElementById('input.income.monthlyRent')).toBeNull();
    expect(screen.queryByRole('button', { name: /Switch to cash purchase/ })).toBeNull();
    const edit = screen.getByRole('link', { name: 'Edit assumptions' });
    expect(href(edit).pathname).toBe('/properties/a/edit');
    expect(href(edit).searchParams.get('returnTo')).toBe('/roi-analysis?property=a');
    expect(href(edit).hash).toBe('#roi-details');
    expect(navigates(edit)).toBe(true);
    expect(browser.assign).not.toHaveBeenCalled();
  });
  it('shows a concise missing-input count and links to the first gap', async () => {
    const p = cashPayload('a');
    delete p.input.expenses!.maintenance;
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: p, missing: [], facts },
    });
    await open();
    expect(screen.queryByRole('region', { name: 'Deal Snapshot' })).toBeNull();
    // Missing projections read as not calculated, never as zero, and one empty state explains why.
    // (Recorded source facts under Analysis details are records, not projections.)
    expect(
      within(screen.getByRole('tabpanel', { name: 'Summary' }))
        .queryAllByText('$0')
        .filter((el) => !el.closest('details')),
    ).toHaveLength(0);
    expect(screen.getByRole('heading', { name: 'No projection yet' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Net Cash Flow by Year' })).toBeNull();
    expect(summaryCard().getByText(/1 input needed to calculate\./)).toBeTruthy();
    const complete = summaryCard().getByRole('link', { name: 'Complete assumptions' });
    expect(href(complete).searchParams.get('field')).toMatch(/^input\.expenses\.maintenance/);
    // The full field-level list belongs to the editor, not the dashboard.
    expect(screen.queryByRole('link', { name: /Maintenance.*fixed annual cost/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/input\.|options\.|Required/);
  });
  it('saves ready with the loaded financing untouched', async () => {
    const p = make();
    p.input.financing = {
      ...p.input.financing,
      loanAmount: 0,
      downPaymentPercent: 40,
      interestRate: 5,
    };
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: p, missing: [], facts },
    });
    await open();
    expect(glance().getByText('$10,800')).toBeTruthy();
    fireEvent.click(toolbarButton('Save ready'));
    await waitFor(() => expect(saveRoiAnalysisAction).toHaveBeenCalledOnce());
    expect(vi.mocked(saveRoiAnalysisAction).mock.calls[0][0]).toMatchObject({
      payload: {
        input: {
          financing: { loanAmount: 0, downPaymentPercent: 40, interestRate: 5, loanTermYears: 30 },
        },
      },
    });
  });
  it.each([0, 60000])(
    'calculates saved property defaults on selection with loan %s',
    async (loanAmount) => {
      const p = make();
      p.input.financing = {
        ...p.input.financing,
        loanAmount,
        downPaymentPercent: loanAmount ? 40 : 100,
        interestRate: loanAmount ? 5 : 0,
      };
      vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
        ok: true,
        data: { payload: p, missing: [], facts },
      });
      await open();
      const expected = calculatePayload(p).base.summaryMetrics.annualCashFlow;
      const formatted = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 0,
      }).format(expected);
      expect(glance().getByText(formatted)).toBeTruthy();
      expect(summaryCard().queryByText('$1,000/mo')).toBeNull();
      expect(screen.getByRole('link', { name: 'Edit assumptions' })).toBeTruthy();
      expect(document.body.textContent).not.toContain('Required');
    },
  );
  it('keeps the view in the return address and guards unsaved edits before leaving', async () => {
    const p = make();
    delete p.input.income!.monthlyRent;
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: p, missing: [], facts },
    });
    await open();
    expect(summaryCard().getByText(/1 input needed to calculate\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Actual vs projected' }));
    const complete = () => summaryCard().getByRole('link', { name: 'Complete assumptions' });
    expect(href(complete()).searchParams.get('field')).toBe('input.income.monthlyRent');
    expect(href(complete()).searchParams.get('returnTo')).toBe(
      '/roi-analysis?property=a&view=actual',
    );
    addScenario('Unsaved case');
    expect(navigates(complete())).toBe(false);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(browser.assign).not.toHaveBeenCalled();
    expect(scenarioName().value).toBe('Unsaved case');
    fireEvent.click(complete());
    fireEvent.click(screen.getByRole('button', { name: 'Save draft and continue' }));
    await waitFor(() => expect(browser.assign).toHaveBeenCalledOnce());
    expect(vi.mocked(browser.assign).mock.calls[0][0]).toBe(complete().getAttribute('href'));
    expect(
      (vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as { payload: ReturnType<typeof make> })
        .payload.scenarios[0].name,
    ).toBe('Unsaved case');
  });
  it('loads a saved zero and intentionally missing assumption ahead of complete property defaults', async () => {
    const p = make();
    p.input.income!.monthlyRent = 0;
    delete p.input.expenses!.insurance;
    vi.mocked(loadSavedRoiAnalysisAction).mockResolvedValue({
      ok: true,
      data: {
        propertyId: 'a',
        payload: p,
        revision: 3,
        status: 'DRAFT',
        missing: [],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    });
    await open();
    expect(summaryCard().queryByText('$0/mo')).toBeNull();
    expect(screen.getByText('Revision 3')).toBeTruthy();
    expect(screen.getByText('Loaded draft - revision 3').className).toMatch(/srOnly/);
    expect(
      href(summaryCard().getByRole('link', { name: 'Complete assumptions' })).searchParams.get(
        'field',
      ),
    ).toBe('input.expenses.insurance');
    fireEvent.click(toolbarButton('Reload saved analysis'));
    await screen.findByLabelText('Save analysis');
    expect(summaryCard().queryByText('$0/mo')).toBeNull();
    expect(screen.queryByText('$10,800')).toBeNull();
    fireEvent.click(toolbarButton('Save draft'));
    await waitFor(() => expect(saveRoiAnalysisAction).toHaveBeenCalledOnce());
    const savedInput = (
      vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as { payload: ReturnType<typeof make> }
    ).payload.input;
    expect(savedInput.income?.monthlyRent).toBe(0);
    expect(savedInput.expenses?.insurance).toBeUndefined();
  });
  it('expands missing sections into real editor targets and keeps a recorded price', async () => {
    const p = make();
    p.input = { purchase: { purchasePrice: 250000 } };
    p.options = {};
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: p, missing: [], facts },
    });
    await open();
    expect(summaryCard().queryByText('$250,000')).toBeNull();
    expect(summaryCard().getByText(/\d+ inputs needed to calculate\./)).toBeTruthy();
    const complete = summaryCard().getByRole('link', { name: 'Complete assumptions' });
    const field = href(complete).searchParams.get('field');
    expect(allFields.some((f) => f.path === field)).toBe(true);
    fireEvent.click(toolbarButton('Save ready'));
    expect(saveRoiAnalysisAction).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(complete));
    expect(browser.assign).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/input\.|options\.|Required/);
  });
});
describe('ROI summary workspace', () => {
  it('supports keyboard selection, guarded switching and correction in a closed disclosure', async () => {
    const user = userEvent.setup();
    render(<RoiWorkspace selection={{ ok: true, data: properties }} />);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Money' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
    await user.keyboard('Property a');
    await user.tab();
    await user.keyboard('{Enter}');
    await screen.findByLabelText('Save analysis');
    fireEvent.click(taxBox());
    const disclosure = taxField().closest('details')!;
    disclosure.open = false;
    fireEvent.click(toolbarButton('Recalculate'));
    await waitFor(() => expect(document.activeElement).toBe(taxField()));
    expect(disclosure.open).toBe(true);
    fireEvent.click(toolbarButton('Change property'));
    const keep = screen.getByRole('button', { name: 'Keep editing' });
    expect(document.activeElement).toBe(keep);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Correct highlighted assumption' }),
    );
    await user.tab();
    expect(document.activeElement).toBe(keep);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(taxBox().checked).toBe(true);
    expect(taxField().value).toBe('');
  });
  it('requires explicit searchable selection and rejects foreign URLs', async () => {
    const { unmount } = render(<RoiWorkspace selection={{ ok: true, data: properties }} />);
    expect(loadRoiDraftAction).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'b Main' } });
    expect(screen.queryByRole('button', { name: /Property a/ })).toBeNull();
    unmount();
    render(<RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="foreign" />);
    await screen.findByText(/unavailable or archived/);
    expect(loadRoiDraftAction).not.toHaveBeenCalled();
  });
  it('calculates automatically, preserves zero, and clears invalid prior results', async () => {
    const p = make();
    p.input.income!.monthlyRent = 0;
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: p, missing: [], facts },
    });
    await open();
    expect(screen.getByRole('region', { name: 'Deal Snapshot' })).toBeTruthy();
    expect(glance().getByText('-$1,200')).toBeTruthy();
    fireEvent.click(taxBox());
    expect(screen.queryByText('-$1,200')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Deal Snapshot' })).toBeNull();
    fireEvent.click(toolbarButton('Save ready'));
    fireEvent.click(toolbarButton('Save draft'));
    expect(saveRoiAnalysisAction).not.toHaveBeenCalled();
    fireEvent.click(taxBox());
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
    expect(glance().getByText('-$1,200')).toBeTruthy();
    fireEvent.click(toolbarButton('Save draft'));
    await waitFor(() => expect(saveRoiAnalysisAction).toHaveBeenCalled());
    const saved = (
      vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as { payload: ReturnType<typeof make> }
    ).payload;
    expect(saved.input.income?.monthlyRent).toBe(0);
    expect(saved.options.tax).toBeUndefined();
  });
  it('saves a draft with missing baseline inputs but not a ready analysis', async () => {
    const p = make();
    delete p.input.income!.monthlyRent;
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: p, missing: [], facts },
    });
    await open();
    fireEvent.click(toolbarButton('Save ready'));
    expect(saveRoiAnalysisAction).not.toHaveBeenCalled();
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText('Saved draft - revision 1');
    expect(
      (vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as { payload: ReturnType<typeof make> })
        .payload.input.income?.monthlyRent,
    ).toBeUndefined();
  });
  it('saves ready, reloads revisions, and keeps edits on conflict and transport failure', async () => {
    await open();
    fireEvent.click(toolbarButton('Save ready'));
    await screen.findByText('Saved ready - revision 1');
    addScenario('Kept case');
    vi.mocked(saveRoiAnalysisAction).mockResolvedValueOnce({
      ok: false,
      code: 'CONFLICT',
      currentRevision: 2,
    });
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText(/A newer revision exists/);
    expect(scenarioName().value).toBe('Kept case');
    fireEvent.click(toolbarButton('Reload saved analysis'));
    fireEvent.click(screen.getByRole('button', { name: 'Discard and continue' }));
    await screen.findByLabelText('Save analysis');
    vi.mocked(saveRoiAnalysisAction).mockRejectedValueOnce(Error('offline'));
    addScenario('Offline case');
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText(/Could not save/);
    expect(scenarioName().value).toBe('Offline case');
  });
  it('closes the menu that something was picked from', async () => {
    await open();
    for (const [entry, name] of [
      ['Save draft', 'Save analysis'],
      ['Recalculate', 'More actions'],
      ['Save ready', 'Save analysis'],
    ]) {
      const menu = screen.getByLabelText(name, { selector: 'summary' });
      fireEvent.click(toolbarButton(entry));
      expect(menu.closest('details')!.open).toBe(false);
      expect(document.activeElement).toBe(menu);
      await waitFor(() => expect(menu.textContent).not.toBe('Saving...'));
    }
    expect(saveRoiAnalysisAction).toHaveBeenCalledTimes(2);
  });
  it('opens a property address in a loading state, never the chooser, and announces the load', async () => {
    let resolve!: (v: Awaited<ReturnType<typeof loadRoiDraftAction>>) => void;
    vi.mocked(loadRoiDraftAction).mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    routeQuery.value = new URLSearchParams('property=a');
    render(<RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="a" />);
    expect(screen.queryByRole('heading', { name: 'Choose a property' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Property a', level: 1 })).toBeTruthy();
    expect(screen.queryByLabelText('Save analysis')).toBeNull();
    expect(
      screen.getAllByRole('status').some((s) => /Loading analysis…/.test(s.textContent ?? '')),
    ).toBe(true);
    expect(screen.getByRole('heading', { name: 'Loading analysis…' })).toBeTruthy();
    await waitFor(() => expect(resolve).toBeDefined());
    await act(async () => resolve({ ok: true, data: { payload: make('a'), missing: [], facts } }));
    await screen.findByLabelText('Save analysis');
    // The load is announced, but not shown again beside the Assumptions source.
    const note = screen.getByText('New analysis - filled in from saved property details.');
    expect(note.className).toMatch(/srOnly/);
    expect(screen.getByRole('link', { name: 'Edit assumptions' })).toBeTruthy();
    expect(summaryCard().queryByRole('definition')).toBeNull();
  });
  it('explains a failed load in place with Retry and Change property', async () => {
    vi.mocked(loadRoiDraftAction).mockRejectedValueOnce(Error('offline'));
    render(<RoiWorkspace selection={{ ok: true, data: properties }} />);
    fireEvent.click(screen.getByRole('button', { name: /Property a/ }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('heading', { name: 'This analysis did not load' })).toBeTruthy();
    expect(alert.textContent).toMatch(/Could not load analysis\. .*Nothing was changed\./);
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry loading' }));
    await screen.findByLabelText('Save analysis');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('guards property change with save/discard and ignores a late property response', async () => {
    let resolve!: (v: Awaited<ReturnType<typeof loadRoiDraftAction>>) => void;
    vi.mocked(loadRoiDraftAction).mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    render(<RoiWorkspace selection={{ ok: true, data: properties }} />);
    fireEvent.click(screen.getByRole('button', { name: /Property a/ }));
    // Property a's request is in flight (it starts once the loading state has painted).
    await waitFor(() => expect(resolve).toBeDefined());
    expect(screen.getByRole('heading', { name: 'Loading analysis…' })).toBeTruthy();
    fireEvent.click(toolbarButton('Change property'));
    fireEvent.click(screen.getByRole('button', { name: /Property b/ }));
    await screen.findByLabelText('Save analysis');
    await act(async () => resolve({ ok: true, data: { payload: make('a'), missing: [], facts } }));
    expect(window.location.search).toBe('?property=b');
    addScenario('Case b');
    fireEvent.click(toolbarButton('Change property'));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save draft and continue' }));
    await screen.findByRole('searchbox');
    expect(
      (vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as { propertyId: string }).propertyId,
    ).toBe('b');
  });
  it('follows changed property props, bare entry and history without stale results', async () => {
    const view = render(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="a" />,
    );
    await screen.findByLabelText('Save analysis');
    let resolve!: (v: Awaited<ReturnType<typeof loadRoiDraftAction>>) => void;
    vi.mocked(loadRoiDraftAction).mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    view.rerender(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="b" />,
    );
    expect(screen.queryByLabelText('Save analysis')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Property b', level: 1 })).toBeTruthy();
    // The requests start once the loading state has painted.
    await waitFor(() => expect(resolve).toBeDefined());
    view.rerender(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="foreign" />,
    );
    await screen.findByText(/unavailable or archived/);
    await act(async () => resolve({ ok: true, data: { payload: make('b'), missing: [], facts } }));
    expect(screen.queryByLabelText('Save analysis')).toBeNull();
    view.rerender(<RoiWorkspace selection={{ ok: true, data: properties }} />);
    expect(screen.getByRole('searchbox')).toBeTruthy();
    act(() => {
      window.history.replaceState(null, '', '/roi-analysis?property=a');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByLabelText('Save analysis');
    act(() => {
      window.history.replaceState(null, '', '/roi-analysis');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByRole('searchbox')).toBeTruthy();
  });
  it('guards external navigation, restores cancel focus and preserves the intended destination through correction', async () => {
    const view = render(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="a" />,
    );
    await screen.findByLabelText('Save analysis');
    addScenario('');
    scenarioName().focus();
    view.rerender(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="b" />,
    );
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(window.location.search).toBe('?property=a&view=compare');
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(document.activeElement).toBe(scenarioName()));
    const change = toolbarButton('Change property');
    change.focus();
    fireEvent.click(change);
    fireEvent.click(screen.getByRole('button', { name: 'Save draft and continue' }));
    expect(saveRoiAnalysisAction).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog').contains(document.activeElement)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Correct highlighted assumption' }));
    await waitFor(() => expect(document.activeElement).toBe(scenarioName()));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(scenarioName().value).toBe('');
    fireEvent.change(scenarioName(), { target: { value: 'Named case' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue property change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft and continue' }));
    await screen.findByRole('searchbox');
    expect(saveRoiAnalysisAction).toHaveBeenCalledWith(
      expect.objectContaining({ propertyId: 'a' }),
    );
  });
  it('discards invalid edits explicitly and clears revoked authorization', async () => {
    const view = render(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="a" />,
    );
    await screen.findByLabelText('Save analysis');
    addScenario('');
    view.rerender(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="b" />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Discard and continue' }));
    await screen.findByLabelText('Save analysis');
    expect(screen.getByRole('heading', { name: 'Property b', level: 1 })).toBeTruthy();
    expect(scenarioName()).toBeNull();
    view.rerender(<RoiWorkspace selection={{ ok: true, data: [] }} initialPropertyId="b" />);
    await screen.findByText(/unavailable or archived/);
    expect(screen.queryByLabelText('Save analysis')).toBeNull();
  });
  it('keeps failed draft focus visible and resumes navigation after correction', async () => {
    const user = userEvent.setup();
    await open();
    fireEvent.click(taxBox());
    const disclosure = taxField().closest('details')!;
    disclosure.open = false;
    await user.click(toolbarButton('Change property'));
    await user.click(screen.getByRole('button', { name: 'Save draft and continue' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Correct highlighted assumption' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(taxField()));
    expect(disclosure.open).toBe(true);
    fireEvent.click(taxBox());
    fireEvent.click(screen.getByRole('button', { name: 'Continue property change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard and continue' }));
    await screen.findByRole('searchbox');
  });
  it('retains a dirty router destination while correcting and saving', async () => {
    const view = render(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="a" />,
    );
    await screen.findByLabelText('Save analysis');
    addScenario('');
    view.rerender(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="b" />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save draft and continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Correct highlighted assumption' }));
    fireEvent.change(scenarioName(), { target: { value: 'Named case' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue property change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft and continue' }));
    await screen.findByRole('heading', { name: 'Property b', level: 1 });
    await screen.findByLabelText('Save analysis');
    expect(window.location.search).toBe('?property=b');
    expect(saveRoiAnalysisAction).toHaveBeenCalledWith(
      expect.objectContaining({ propertyId: 'a' }),
    );
  });
  it('invalidates a late save when clean URL navigation is accepted', async () => {
    const view = render(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="a" />,
    );
    await screen.findByLabelText('Save analysis');
    let resolve!: (v: Awaited<ReturnType<typeof saveRoiAnalysisAction>>) => void;
    vi.mocked(saveRoiAnalysisAction).mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    fireEvent.click(toolbarButton('Save draft'));
    view.rerender(
      <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="b" />,
    );
    await screen.findByLabelText('Save analysis');
    await act(async () => resolve({ ok: false, code: 'CONFLICT', currentRevision: 7 }));
    expect(screen.queryByText(/A newer revision exists/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Property b', level: 1 })).toBeTruthy();
    expect(toolbarButton('Save draft').hasAttribute('disabled')).toBe(false);
  });
  it('uses live router queries even when the server initial property prop is unchanged', async () => {
    const selection = { ok: true as const, data: properties };
    routeQuery.value = new URLSearchParams('property=a');
    const view = render(<RoiWorkspace selection={selection} initialPropertyId="a" />);
    await screen.findByLabelText('Save analysis');
    routeQuery.value = new URLSearchParams('property=b');
    view.rerender(<RoiWorkspace selection={selection} initialPropertyId="a" />);
    await screen.findByRole('heading', { name: 'Property b', level: 1 });
    await screen.findByLabelText('Save analysis');
    routeQuery.value = new URLSearchParams();
    view.rerender(<RoiWorkspace selection={selection} initialPropertyId="a" />);
    expect(screen.getByRole('searchbox')).toBeTruthy();
    routeQuery.value = new URLSearchParams('property=foreign');
    view.rerender(<RoiWorkspace selection={selection} initialPropertyId="a" />);
    await screen.findByText(/unavailable or archived/);
    expect(screen.queryByLabelText('Save analysis')).toBeNull();
  });
  it('guards ordinary same-route sidebar links while preserving modified-click gestures', async () => {
    render(
      <>
        <a href="/roi-analysis">ROI sidebar entry</a>
        <a href="/roi-analysis?property=b">Other property route</a>
        <RoiWorkspace selection={{ ok: true, data: properties }} initialPropertyId="a" />
      </>,
    );
    await screen.findByLabelText('Save analysis');
    addScenario('bad');
    const link = screen.getByRole('link', { name: 'ROI sidebar entry' });
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(fireEvent.click(link)).toBe(false);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(scenarioName().value).toBe('bad');
    fireEvent.click(screen.getByRole('link', { name: 'Other property route' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard and continue' }));
    await screen.findByRole('heading', { name: 'Property b', level: 1 });
    fireEvent.click(link);
    expect(screen.getByRole('searchbox')).toBeTruthy();
  });
  it('keeps all-cash and fixed zero cost overrides in the public payload', () => {
    const p = make();
    const v = valuesFrom(p);
    v['input.financing.loanAmount'] = '0';
    v['input.financing.downPaymentPercent'] = '100';
    v['input.expenses.maintenance'] = '0';
    v['input.expenses.maintenancePercent'] = '8';
    const edited = PayloadSchema.parse(applyValues(p, v, false));
    expect(edited.input.expenses?.maintenance).toBe(0);
    expect(edited.input.financing?.loanAmount).toBe(0);
    v['input.expenses.maintenance'] = '';
    expect(applyValues(p, v, false).input.expenses?.maintenance).toBeUndefined();
  });
});

describe('ROI projection interactions', () => {
  const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });

  it('supports arrow/Home/End navigation across six working views and exact tables', async () => {
    await open();
    tab('Charts');
    // Reference sub-tab order: Equity is first and selected by default.
    const equity = screen.getByRole('tab', { name: 'Equity' });
    expect(equity.getAttribute('aria-selected')).toBe('true');
    equity.focus();
    const expected = ['Cash flow', 'Expenses', 'Amortization', 'Exit', 'Sensitivity'];
    for (const name of expected) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
      expect(document.activeElement).toBe(screen.getByRole('tab', { name }));
      expect(document.activeElement?.getAttribute('aria-selected')).toBe('true');
    }
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toBe(equity);
    tab('Cash flow');
    const cash = screen.getByRole('tab', { name: 'Cash flow' });
    const annual = screen.getByRole('table', { name: /Projection amounts/ });
    expect(within(annual).getAllByRole('row')).toHaveLength(2);
    expect(within(annual).getAllByText('$10,800.00')).toHaveLength(3);
    fireEvent.keyDown(cash, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Sensitivity' }));
    tab('Amortization');
    expect(screen.getByText(/All-cash purchase · debt service/)).toBeTruthy();
    expect(screen.queryByRole('table', { name: /Annual loan payments/ })).toBeNull();
  });

  it('preserves typed invalid assumptions across tabs and focuses their recovery from Charts', async () => {
    await open();
    fireEvent.click(taxBox());
    tab('Charts');
    tab('Sensitivity');
    expect(screen.queryByRole('button', { name: 'Update sensitivity' })).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Complete your assumptions to see charts' }),
    ).toBeTruthy();
    expect(screen.queryByRole('table', { name: /Year 1 cash-on-cash/ })).toBeNull();
    fireEvent.click(toolbarButton('Recalculate'));
    await waitFor(() => expect(document.activeElement).toBe(taxField()));
    expect(screen.getByRole('tab', { name: 'Summary' }).getAttribute('aria-selected')).toBe('true');
    expect(taxBox().checked).toBe(true);
    fireEvent.click(taxBox());
    fireEvent.click(toolbarButton('Recalculate'));
    tab('Charts');
    expect(screen.getByRole('tab', { name: 'Sensitivity' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByRole('table', { name: /Year 1 cash-on-cash/ })).toBeTruthy();
    tab('Cash flow');
    const table = screen.getByRole('table', { name: /Projection amounts/ });
    expect(within(table).getAllByText('$10,800.00')).toHaveLength(3);
  });
  it('recovers invalid probe ranges, retains probe controls across tabs and saves only the base', async () => {
    await open();
    tab('Charts');
    tab('Sensitivity');
    // Reference layout: the range form sits behind "Customize ranges".
    expect(screen.queryByRole('button', { name: 'Update sensitivity' })).toBeNull();
    const customize = screen.getByRole('button', { name: 'Customize ranges' });
    fireEvent.click(customize);
    expect(customize.getAttribute('aria-expanded')).toBe('true');
    change('Minimum rent ($ / month)', 'bad');
    fireEvent.click(screen.getByRole('button', { name: 'Update sensitivity' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Minimum rent/);
    expect(screen.queryByRole('table', { name: /Year 1 cash-on-cash/ })).toBeNull();
    tab('Equity');
    tab('Sensitivity');
    expect(
      (screen.getByLabelText('Minimum rent ($ / month)', { exact: true }) as HTMLInputElement)
        .value,
    ).toBe('bad');
    change('Minimum rent ($ / month)', '900');
    fireEvent.click(screen.getByRole('button', { name: 'Update sensitivity' }));
    expect(screen.getByRole('table', { name: /Year 1 cash-on-cash/ })).toBeTruthy();
    change('Sensitivity metric', 'irr');
    expect(screen.getByRole('table', { name: /Hold-period leveraged IRR/ })).toBeTruthy();
    const initialShowValues = (screen.getByLabelText('Show values') as HTMLInputElement).checked;
    fireEvent.click(screen.getByLabelText('Show values'));
    expect((screen.getByLabelText('Show values') as HTMLInputElement).checked).toBe(
      !initialShowValues,
    );
    tab('Exit');
    change('Probe exit year', '2.5');
    fireEvent.click(screen.getByRole('button', { name: 'Update exit comparison', hidden: true }));
    expect(screen.getByRole('alert').textContent).toMatch(/whole number/);
    change('Probe exit year', '5');
    change('Probe selling costs (%)', '6');
    change('Probe sale price override ($)', '80000');
    fireEvent.click(screen.getByRole('button', { name: 'Update exit comparison', hidden: true }));
    const exit = screen.getByRole('table', { name: /Exit horizon comparison/ });
    expect(within(exit).getByText('$75,200.00')).toBeTruthy();
    expect(within(exit).getByText('$29,200.00')).toBeTruthy();
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText('Saved draft - revision 1');
    fireEvent.click(toolbarButton('Save ready'));
    await screen.findByText('Saved ready - revision 2');
    for (const [call] of vi.mocked(saveRoiAnalysisAction).mock.calls) {
      expect((call as { payload: ReturnType<typeof make> }).payload.input.appreciationExit).toEqual(
        make().input.appreciationExit,
      );
      expect((call as { payload: ReturnType<typeof make> }).payload.input.income).toEqual(
        make().input.income,
      );
    }
    expect(screen.getByRole('tab', { name: 'Exit' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    fireEvent.click(toolbarButton('Reload saved analysis'));
    await screen.findByLabelText('Save analysis');
    expect(screen.getByRole('tab', { name: 'Charts' }).getAttribute('aria-selected')).toBe('true');
    expect(
      (screen.getByLabelText('Probe exit year', { exact: true }) as HTMLInputElement).value,
    ).toBe('1');
    // Redraws every chart about ten times: some four seconds, more when other tests run beside it.
  }, 20_000);

  it('sends incomplete charts to the property editor and keeps overflow drafts saveable', async () => {
    const incomplete = make();
    delete incomplete.input.income!.monthlyRent;
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: incomplete, missing: [], facts },
    });
    await open();
    tab('Charts');
    tab('Exit');
    expect(
      screen.getByRole('heading', { name: 'Complete your assumptions to see charts' }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review assumptions' }));
    const target = new URL(vi.mocked(browser.assign).mock.calls[0][0], 'http://local.test');
    expect(target.pathname).toBe('/properties/a/edit');
    expect(target.searchParams.get('field')).toBe('input.income.monthlyRent');
    expect(target.searchParams.get('returnTo')).toBe(
      '/roi-analysis?property=a&view=charts&chart=exit',
    );
    cleanup();
    const overflow = make();
    overflow.input.income!.monthlyRent = 10000000000;
    overflow.input.income!.annualRentGrowth = 100;
    overflow.input.appreciationExit!.holdingPeriodYears = 50;
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: overflow, missing: [], facts },
    });
    await open();
    fireEvent.click(toolbarButton('Recalculate'));
    expect(screen.getAllByText(/safe monetary precision/).length).toBeGreaterThan(0);
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText('Saved draft - revision 1');
    expect(screen.getAllByText(/safe monetary precision/).length).toBeGreaterThan(0);
    expect(
      (vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as { payload: ReturnType<typeof make> })
        .payload.input.income?.monthlyRent,
    ).toBe(10000000000);
  });
  it('keeps chart edits guarded and clears all panels on accepted property history changes', async () => {
    await open();
    addScenario('Chart case');
    tab('Charts');
    tab('Equity');
    act(() => {
      window.history.replaceState(null, '', '/roi-analysis?property=b');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(window.location.search).toBe('?property=a&view=charts');
    expect(screen.getByRole('tab', { name: 'Equity' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(toolbarButton('Change property'));
    fireEvent.click(screen.getByRole('button', { name: 'Discard and continue' }));
    expect(screen.queryByRole('tab', { name: 'Charts' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Property b/ }));
    await screen.findByLabelText('Save analysis');
    tab('Charts');
    expect(screen.getByRole('tab', { name: 'Equity' }).getAttribute('aria-selected')).toBe('true');
    tab('Cash flow');
    const table = screen.getByRole('table', { name: /Projection amounts/ });
    expect(within(table).getAllByText('$10,800.00')).toHaveLength(3);
  });
});

describe('scenario examples and merged failure recovery', () => {
  const field = (path: string) =>
    document.getElementById(`scenarios.0.${path}`) as HTMLInputElement;
  async function create() {
    await open();
    addScenario('Stress case');
    fireEvent.change(field('overrides.expenses.maintenance'), { target: { value: '0' } });
  }
  it('previews examples without edits, warns about inherited fixed zero and saves/reloads an edited example', async () => {
    const p = make('a');
    p.input.expenses!.maintenance = 0;
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: p, missing: [], facts },
    });
    await open();
    const panel = openWhatIf();
    fireEvent.change(panel.getByLabelText('Start from'), { target: { value: 'preset:Best Case' } });
    // A preset is a temporary what-if: nothing is saved or marked unsaved yet.
    expect(panel.getByText(/Fixed maintenance of/).textContent).toContain('$0.00');
    // The engine uses the fixed amount, so its slider is shown instead of the percentage.
    expect(document.getElementById('whatif.expenses.maintenancePercent')).toBeNull();
    const fixed = document.getElementById('whatif.expenses.maintenance') as HTMLInputElement;
    expect(fixed.value).toBe('0');
    expect(fixed.getAttribute('aria-describedby')).toContain('whatif.expenses.maintenance-note');
    expect(document.getElementById('whatif.expenses.maintenance-note')!.textContent).toMatch(
      /Fixed annual amount, which takes precedence over a maintenance percentage/,
    );
    expect(panel.queryByRole('button', { name: /Save/ })).toBeNull();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    // A case is created separately on Compare; the preset is not copied into it.
    addScenario('My best case');
    expect(field('overrides.expenses.maintenancePercent').value).toBe('');
    expect(field('overrides.expenses.maintenance').value).toBe('');
    fireEvent.change(field('overrides.expenses.maintenancePercent'), { target: { value: '3' } });
    fireEvent.change(field('overrides.income.annualRentGrowth'), { target: { value: '5' } });
    fireEvent.change(field('overrides.income.vacancyRate'), { target: { value: '4' } });
    fireEvent.click(toolbarButton('Save ready'));
    await screen.findByText('Saved ready - revision 1');
    const saved = vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as {
      payload: ReturnType<typeof make>;
    };
    expect(saved.payload.input).toEqual(p.input);
    expect(saved.payload.scenarios[0]).toMatchObject({
      name: 'My best case',
      overrides: {
        income: { vacancyRate: 4, annualRentGrowth: 5 },
        expenses: { maintenancePercent: 3 },
      },
    });
    vi.mocked(loadSavedRoiAnalysisAction).mockResolvedValueOnce({
      ok: true,
      data: {
        propertyId: 'a',
        payload: saved.payload,
        status: 'READY',
        revision: 1,
        missing: [],
        createdAt: '',
        updatedAt: '',
      },
    });
    fireEvent.click(toolbarButton('Reload saved analysis'));
    await screen.findByLabelText('Save analysis');
    expect(field('name').value).toBe('My best case');
    expect(field('overrides.income.vacancyRate').value).toBe('4');
  });
  it.each(['loan', 'overflow'])(
    'recalculation focuses the visible %s recovery target and preserves every override',
    async (kind) => {
      await create();
      if (kind === 'loan')
        fireEvent.change(field('overrides.financing.loanAmount'), { target: { value: '100001' } });
      else {
        fireEvent.change(field('overrides.income.annualRentGrowth'), { target: { value: '100' } });
        fireEvent.change(field('overrides.appreciationExit.holdingPeriodYears'), {
          target: { value: '50' },
        });
      }
      fireEvent.click(screen.getByRole('tab', { name: 'Charts' }));
      fireEvent.click(toolbarButton('Recalculate'));
      const target =
        kind === 'loan'
          ? field('overrides.financing.loanAmount')
          : document.getElementById('scenarios.0');
      await waitFor(() => expect(document.activeElement).toBe(target));
      // Corrected in Compare → Saved cases, never in the temporary What if.
      expect(screen.getByRole('tab', { name: 'Compare' }).getAttribute('aria-selected')).toBe(
        'true',
      );
      expect(screen.getByRole('region', { name: 'Saved cases' }).contains(target)).toBe(true);
      expect(screen.queryByRole('dialog', { name: 'What if' })).toBeNull();
      expect(target?.closest('[hidden]')).toBeNull();
      if (kind === 'loan') {
        expect(field('overrides.financing.loanAmount').value).toBe('100001');
        expect(field('overrides.financing.loanAmount').getAttribute('aria-invalid')).toBe('true');
        expect(field('overrides.financing.loanAmount').closest('details')?.open).toBe(true);
        fireEvent.change(field('overrides.financing.loanAmount'), { target: { value: '50000' } });
      } else {
        expect(field('overrides.income.annualRentGrowth').value).toBe('100');
        expect(field('overrides.appreciationExit.holdingPeriodYears').value).toBe('50');
        fireEvent.change(field('overrides.appreciationExit.holdingPeriodYears'), {
          target: { value: '1' },
        });
      }
      expect(field('overrides.expenses.maintenance').value).toBe('0');
      expect(field('name').value).toBe('Stress case');
      fireEvent.click(toolbarButton('Recalculate'));
      fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
      expect(screen.getByRole('region', { name: 'Scenario metrics' })).toBeTruthy();
    },
  );
  it.each([false, true])(
    'server calculation errors recover without losing drafts (guarded: %s)',
    async (guarded) => {
      await create();
      fireEvent.change(field('overrides.income.annualRentGrowth'), { target: { value: '100' } });
      fireEvent.change(field('overrides.appreciationExit.holdingPeriodYears'), {
        target: { value: '50' },
      });
      vi.mocked(saveRoiAnalysisAction).mockImplementationOnce(async (request) => {
        try {
          calculatePayload((request as { payload: ReturnType<typeof make> }).payload);
        } catch (error) {
          return { ok: false, code: 'INVALID', issues: issues(error) };
        }
        throw Error('Expected invalid merged scenario');
      });
      fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
      if (guarded) fireEvent.click(toolbarButton('Change property'));
      fireEvent.click(
        guarded
          ? screen.getByRole('button', { name: 'Save draft and continue' })
          : toolbarButton('Save draft'),
      );
      if (guarded) {
        const correct = await screen.findByRole('button', {
          name: 'Correct highlighted assumption',
        });
        await waitFor(() => expect(screen.getByRole('alertdialog').contains(document.activeElement)).toBe(true));
        fireEvent.click(correct);
      }
      await waitFor(() =>
        expect(document.activeElement).toBe(document.getElementById('scenarios.0')),
      );
      expect(field('overrides.expenses.maintenance').value).toBe('0');
      expect(field('overrides.income.annualRentGrowth').value).toBe('100');
      expect(field('overrides.appreciationExit.holdingPeriodYears').value).toBe('50');
      fireEvent.change(field('overrides.appreciationExit.holdingPeriodYears'), {
        target: { value: '1' },
      });
      if (guarded) {
        fireEvent.click(screen.getByRole('button', { name: 'Continue property change' }));
        fireEvent.click(screen.getByRole('button', { name: 'Save draft and continue' }));
        await screen.findByRole('searchbox');
      } else {
        fireEvent.click(toolbarButton('Save draft'));
        await screen.findByText('Saved draft - revision 1');
      }
      const saved = vi.mocked(saveRoiAnalysisAction).mock.calls[1][0] as {
        payload: ReturnType<typeof make>;
      };
      expect(saved.payload.input).toEqual(make('a').input);
      expect(saved.payload.scenarios[0]).toMatchObject({
        name: 'Stress case',
        overrides: {
          income: { annualRentGrowth: 100 },
          appreciationExit: { holdingPeriodYears: 1 },
          expenses: { maintenance: 0 },
        },
      });
    },
  );
  it('renders saved calculation options with labels and restores inheritance deliberately', async () => {
    const p = payload('a');
    vi.mocked(loadRoiDraftAction).mockResolvedValueOnce({
      ok: true,
      data: { payload: p, missing: [], facts },
    });
    await open();
    showCase(p.scenarios[0].name);
    fireEvent.click(screen.getByText('Calculation options'));
    expect(screen.getByText('Federal income tax (%)', { selector: 'dt' })).toBeTruthy();
    expect(screen.getByText('Discount rate', { selector: 'dt' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Saved cases' }).querySelector('pre')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Use base calculation options' }));
    fireEvent.click(toolbarButton('Save ready'));
    await screen.findByText('Saved ready - revision 1');
    const saved = vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as {
      payload: ReturnType<typeof make>;
    };
    expect(saved.payload.scenarios[0].options).toBeUndefined();
    expect(saved.payload.options).toEqual(p.options);
  });
});

it('creates, validates, saves and removes named scenarios through shared state', async () => {
  await open();
  addScenario('Rent case');
  const override = document.getElementById(
    'scenarios.0.overrides.income.monthlyRent',
  ) as HTMLInputElement;
  fireEvent.change(override, { target: { value: 'invalid' } });
  fireEvent.click(toolbarButton('Save draft'));
  await waitFor(() => expect(document.activeElement).toBe(override));
  expect(override.closest('[hidden], details:not([open])')).toBeNull();
  expect(override.value).toBe('invalid');
  expect(saveRoiAnalysisAction).not.toHaveBeenCalled();
  fireEvent.change(override, { target: { value: '1200' } });
  fireEvent.click(toolbarButton('Recalculate'));
  fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
  expect(screen.getByRole('region', { name: 'Scenario metrics' }).textContent).toContain(
    'Rent case',
  );
  expect(screen.getByRole('region', { name: 'Scenario metrics' }).textContent).toContain(
    '$13,200.00',
  );
  expect(screen.getByRole('region', { name: 'Scenario metrics' }).textContent).toContain(
    '$2,400.00',
  );
  fireEvent.click(toolbarButton('Save ready'));
  await screen.findByText('Saved ready - revision 1');
  const saved = vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as {
    payload: ReturnType<typeof make>;
  };
  expect(saved.payload.input.income?.monthlyRent).toBe(1000);
  expect(saved.payload.scenarios[0].overrides.income?.monthlyRent).toBe(1200);
  expect(saved.payload.scenarios[0].name).toBe('Rent case');
  fireEvent.click(screen.getByRole('button', { name: 'Remove Rent case' }));
  expect(screen.queryByLabelText('Case name')).toBeNull();
  fireEvent.click(toolbarButton('Change property'));
  expect(screen.getByRole('alertdialog')).toBeTruthy();
});

it('retains scenario edits through conflicts and invalid navigation recovery, then reloads per property', async () => {
  const stored = make('a');
  stored.scenarios = [
    { id: 'saved-case', name: 'Saved case', overrides: { expenses: { maintenance: 0 } } },
  ];
  vi.mocked(loadSavedRoiAnalysisAction).mockImplementation(async (id) => ({
    ok: true,
    data:
      id === 'a'
        ? {
            propertyId: 'a',
            payload: stored,
            status: 'READY',
            revision: 4,
            missing: [],
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          }
        : null,
  }));
  await open();
  showCase('Saved case');
  const name = () => document.getElementById('scenarios.0.name') as HTMLInputElement;
  expect(name().value).toBe('Saved case');
  fireEvent.change(name(), { target: { value: '' } });
  fireEvent.click(toolbarButton('Change property'));
  fireEvent.click(screen.getByRole('button', { name: 'Save draft and continue' }));
  expect(screen.getByRole('alertdialog').contains(document.activeElement)).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Correct highlighted assumption' }));
  await waitFor(() => expect(document.activeElement).toBe(name()));
  expect(name().value).toBe('');
  fireEvent.change(name(), { target: { value: 'Kept case' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel property change' }));
  vi.mocked(saveRoiAnalysisAction).mockResolvedValue({ ok: false, code: 'CONFLICT' });
  fireEvent.click(toolbarButton('Save draft'));
  await screen.findByText(/A newer revision exists/);
  expect(name().value).toBe('Kept case');
  expect(vi.mocked(saveRoiAnalysisAction).mock.calls[0][0]).toMatchObject({
    expectedRevision: 4,
    payload: { scenarios: [{ name: 'Kept case', overrides: { expenses: { maintenance: 0 } } }] },
  });
  fireEvent.click(toolbarButton('Reload saved analysis'));
  fireEvent.click(screen.getByRole('button', { name: /Discard/ }));
  // Discarding reloads the saved analysis and leaves What if; the saved case is intact.
  await screen.findByLabelText('Save analysis');
  expect(screen.queryByRole('dialog', { name: 'What if' })).toBeNull();
  showCase('Saved case');
  expect(name().value).toBe('Saved case');
  fireEvent.click(toolbarButton('Change property'));
  fireEvent.click(screen.getByRole('button', { name: /Property b/ }));
  await screen.findByLabelText('Save analysis');
  // Property b has no cases, and property a's what-if never follows to it.
  expect(screen.queryByRole('dialog', { name: 'What if' })).toBeNull();
  expect(
    Array.from((openWhatIf().getByLabelText('Start from') as HTMLSelectElement).options)
      .map((o) => o.value)
      .filter((v) => v.startsWith('case:')),
  ).toEqual([]);
  expect(document.getElementById('scenarios.0.name')).toBeNull();
});

it('saves benchmark selections across panels and restores them by property', async () => {
  await open();
  fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
  let panel = within(screen.getByRole('tabpanel', { name: 'Compare' }));
  expect((panel.getByRole('checkbox', { name: 'S&P 500' }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(panel.getByRole('checkbox', { name: 'US Bonds' }));
  fireEvent.click(panel.getByRole('checkbox', { name: 'Nasdaq 100' }));
  expect(panel.getByText(/Selection limit/)).toBeTruthy();
  expect((panel.getByRole('checkbox', { name: 'Nasdaq 100' }) as HTMLInputElement).checked).toBe(
    false,
  );
  fireEvent.click(toolbarButton('Recalculate'));
  expect(panel.getByRole('region', { name: 'Same-capital asset comparison' })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
  fireEvent.click(toolbarButton('Save draft'));
  await waitFor(() => expect(saveRoiAnalysisAction).toHaveBeenCalled());
  const request = vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as {
    payload: ReturnType<typeof make>;
  };
  expect(request.payload.benchmarks.map((b) => b.type)).toEqual(['sp500', 'bonds']);
  expect(request.payload.scenarios).toEqual([]);
  vi.mocked(loadSavedRoiAnalysisAction).mockResolvedValue({
    ok: true,
    data: {
      payload: request.payload,
      revision: 1,
      status: 'DRAFT',
      propertyId: 'a',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      missing: [],
    },
  } as never);
  fireEvent.click(toolbarButton('Reload saved analysis'));
  await screen.findByLabelText('Save analysis');
  // Benchmarks shows the fixed RealROI market set; the saved selection lives on Compare.
  fireEvent.click(screen.getByRole('tab', { name: 'Benchmarks' }));
  panel = within(screen.getByRole('tabpanel', { name: 'Benchmarks' }));
  expect(panel.queryByRole('checkbox', { name: 'US Bonds' })).toBeNull();
  expect(panel.getByRole('region', { name: 'Investment comparison' }).textContent).toContain(
    'Nasdaq 100',
  );
  fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
  panel = within(screen.getByRole('tabpanel', { name: 'Compare' }));
  expect((panel.getByRole('checkbox', { name: 'US Bonds' }) as HTMLInputElement).checked).toBe(
    true,
  );
  fireEvent.click(toolbarButton('Change property'));
  vi.mocked(loadSavedRoiAnalysisAction).mockResolvedValue({ ok: true, data: null });
  fireEvent.click(screen.getByRole('button', { name: /Property b/ }));
  await screen.findByLabelText('Save analysis');
  fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
  expect(
    (
      within(screen.getByRole('tabpanel', { name: 'Compare' })).getByRole('checkbox', {
        name: 'US Bonds',
      }) as HTMLInputElement
    ).checked,
  ).toBe(false);
});

it('keeps invalid custom text across sections, focuses correction and saves explicit assumptions', async () => {
  await open();
  fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
  let panel = within(screen.getByRole('tabpanel', { name: 'Compare' }));
  fireEvent.click(panel.getByRole('button', { name: 'Add custom reference' }));
  fireEvent.change(panel.getByLabelText('Custom name'), { target: { value: 'My reference' } });
  fireEvent.change(panel.getByLabelText(/Custom total return/), { target: { value: 'oops' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
  fireEvent.click(toolbarButton('Save draft'));
  await waitFor(() => expect(document.activeElement?.id).toBe('benchmarks.1.historicalCAGR'));
  panel = within(screen.getByRole('tabpanel', { name: 'Compare' }));
  expect((panel.getByLabelText(/Custom total return/) as HTMLInputElement).value).toBe('oops');
  fireEvent.change(panel.getByLabelText(/Custom total return/), { target: { value: '-5' } });
  fireEvent.change(panel.getByLabelText(/Custom yield/), { target: { value: '0' } });
  fireEvent.change(panel.getByLabelText(/Custom volatility/), { target: { value: '12' } });
  fireEvent.change(panel.getByLabelText(/Custom source/), {
    target: { value: 'Manager reference period 2000-2024; unverified' },
  });
  fireEvent.click(toolbarButton('Save draft'));
  await waitFor(() => expect(saveRoiAnalysisAction).toHaveBeenCalledTimes(1));
  const request = vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as {
    payload: ReturnType<typeof make>;
  };
  expect(request.payload.benchmarks.find((benchmark) => benchmark.type === 'custom')).toMatchObject(
    {
      name: 'My reference',
      historicalCAGR: -5,
      averageYield: 0,
      volatility: 12,
    },
  );
});

describe('compact header and section-preserving assumptions round trip', () => {
  const returnTo = () =>
    href(screen.getByRole('link', { name: 'Edit assumptions' })).searchParams.get('returnTo');
  const selected = (name: string) =>
    screen.getByRole('tab', { name }).getAttribute('aria-selected') === 'true';
  it('reopens the section, chart sub-tab and period named by the address', async () => {
    routeQuery.value = new URLSearchParams('property=a&view=charts&chart=sensitivity&period=YTD');
    render(<RoiWorkspace selection={{ ok: true, data: properties }} />);
    await screen.findByLabelText('Save analysis');
    expect(selected('Charts') && selected('Sensitivity')).toBe(true);
    expect(returnTo()).toBe('/roi-analysis?property=a&view=charts&chart=sensitivity&period=YTD');
    fireEvent.click(screen.getByRole('tab', { name: 'Amortization' }));
    expect(window.location.search).toBe('?property=a&view=charts&chart=amortization&period=YTD');
    expect(screen.queryByRole('tab', { name: 'Scenarios' })).toBeNull();
    for (const [tabName, view] of [
      ['Benchmarks', 'benchmarks'],
      ['Compare', 'compare'],
    ]) {
      fireEvent.click(screen.getByRole('tab', { name: tabName }));
      expect(returnTo()).toBe(`/roi-analysis?property=a&view=${view}&period=YTD`);
    }
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
    expect(returnTo()).toBe('/roi-analysis?property=a&period=YTD');
  });
  it('ignores unsupported sections and sub-tabs in the address', async () => {
    routeQuery.value = new URLSearchParams('property=a&view=evil&chart=nope');
    render(<RoiWorkspace selection={{ ok: true, data: properties }} />);
    await screen.findByLabelText('Save analysis');
    expect(selected('Summary')).toBe(true);
    expect(returnTo()).toBe('/roi-analysis?property=a');
  });
  it('guards unsaved edits before editing from Sensitivity and returns there', async () => {
    await open();
    addScenario('Kept case');
    fireEvent.click(screen.getByRole('tab', { name: 'Charts' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Sensitivity' }));
    fireEvent.click(screen.getByRole('link', { name: 'Edit assumptions' }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(browser.assign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save draft and continue' }));
    await waitFor(() => expect(browser.assign).toHaveBeenCalled());
    const target = new URL(vi.mocked(browser.assign).mock.calls[0][0], 'http://local.test');
    expect(target.searchParams.get('returnTo')).toBe(
      '/roi-analysis?property=a&view=charts&chart=sensitivity',
    );
    expect(saveRoiAnalysisAction).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'DRAFT', propertyId: 'a' }),
    );
  });
  it('keeps assumptions as one keyboard-reachable edit link and secondary actions', async () => {
    const user = userEvent.setup();
    await open();
    const edit = screen.getByRole('link', { name: 'Edit assumptions' });
    expect(summaryCard().queryByRole('button', { name: /details/ })).toBeNull();
    edit.focus();
    expect(document.activeElement).toBe(edit);
    await user.tab();
    expect(document.activeElement).not.toBe(edit);
    const menu = screen.getByLabelText('More actions', { selector: 'summary' });
    const disclosure = menu.closest('details')!;
    menu.focus();
    expect(document.activeElement).toBe(menu);
    disclosure.open = true;
    fireEvent.keyDown(within(disclosure).getByRole('button', { name: 'Recalculate' }), {
      key: 'Escape',
    });
    expect(disclosure.open).toBe(false);
    expect(document.activeElement).toBe(menu);
    disclosure.open = true;
    fireEvent.click(within(disclosure).getByRole('button', { name: 'Change property' }));
    expect(disclosure.isConnected && disclosure.open).toBe(false);
    expect(screen.getByRole('searchbox')).toBeTruthy();
  });
});

describe('What if: one shared, scoped simulation across views', () => {
  const strip = () => screen.queryAllByRole('region', { name: 'Active what if' });
  const visibleStrip = () => {
    const shown = strip().filter((s) => !s.closest('[hidden]'));
    expect(shown).toHaveLength(1);
    return within(shown[0]);
  };
  const rentField = () => document.getElementById('whatif.income.monthlyRent') as HTMLInputElement;

  it('moves the existing metrics live from Suggested changes sliders, then resets', async () => {
    await open();
    expect(strip()).toHaveLength(0);
    const snapshot = () => screen.getByRole('region', { name: 'Deal Snapshot' });
    const baseline = snapshot().textContent;
    const panel = openWhatIf();
    expect(
      panel.getByText(/Temporary\. Nothing here changes your saved analysis or records/),
    ).toBeTruthy();
    // Sliders sit directly under Suggested changes; there is no text-entry form or save step.
    const suggested = within(panel.getByRole('region', { name: 'Suggested changes' }));
    expect(suggested.getAllByRole('slider').length).toBeGreaterThanOrEqual(10);
    expect(panel.queryAllByRole('textbox')).toHaveLength(0);
    expect(panel.queryByRole('button', { name: /Save|Apply/ })).toBeNull();
    const rent = suggested.getByRole('slider', { name: 'Monthly rent' }) as HTMLInputElement;
    expect(rent).toBe(rentField());
    expect([rent.min, rent.max, rent.step, rent.value]).toEqual(['500', '1500', '10', '1000']);
    expect(rent.getAttribute('aria-valuetext')).toBe('$1,000/mo, baseline');
    fireEvent.change(rent, { target: { value: '1200' } });
    expect(rent.getAttribute('aria-valuetext')).toBe('$1,200/mo');
    expect(document.getElementById('whatif.income.monthlyRent-note')!.textContent).toContain(
      'Baseline $1,000/mo',
    );
    // Temporary edits are not unsaved analysis changes.
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(whatIfTrigger().textContent).toContain('1 change');
    expect(visibleStrip().getByRole('status').textContent).toBe(
      'SimulatedWhat if · 1 change, not saved',
    );
    // No duplicate comparison: no chips, metric table or extra charts.
    expect(screen.queryByRole('list', { name: 'Changed assumptions' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Baseline and simulated values' })).toBeNull();
    expect(screen.queryByRole('img', { name: /baseline and what if/ })).toBeNull();
    // The existing metrics carry the simulated figure and its change from baseline.
    expect(snapshot().textContent).not.toBe(baseline);
    expect(snapshot().textContent).toMatch(/vs baseline/);
    const moved = snapshot().textContent;
    fireEvent.change(rent, { target: { value: '1250' } });
    expect(snapshot().textContent).not.toBe(moved);
    for (const name of ['Actual vs projected', 'Charts', 'Benchmarks', 'Compare']) {
      fireEvent.click(screen.getByRole('tab', { name }));
      expect(visibleStrip().getByRole('button', { name: 'Edit what if' })).toBeTruthy();
      expect(screen.queryAllByRole('table', { name: /Baseline and simulated/ })).toHaveLength(0);
    }
    // Compare adds the temporary case as an unsaved column beside saved cases.
    expect(
      within(screen.getByRole('region', { name: 'Scenario metrics' })).getByRole('columnheader', {
        name: 'What if (not saved)',
      }),
    ).toBeTruthy();
    // Back at the baseline mark, the slider inherits the baseline again.
    fireEvent.change(rent, { target: { value: '1000' } });
    expect(strip()).toHaveLength(0);
    fireEvent.change(rent, { target: { value: '1100' } });
    fireEvent.click(visibleStrip().getByRole('button', { name: 'Reset to baseline' }));
    expect(strip()).toHaveLength(0);
    expect(rentField().value).toBe('1000');
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
    expect(snapshot().textContent).toBe(baseline);
    // Saving after a reset stores the untouched baseline and no case.
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText('Saved draft - revision 1');
    const saved = vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as {
      payload: ReturnType<typeof make>;
    };
    expect(saved.payload.input).toEqual(make().input);
    expect(saved.payload.scenarios).toEqual([]);
  });

  it('keeps baseline, records and saved cases unchanged while simulating', async () => {
    await open();
    openWhatIf();
    fireEvent.change(rentField(), { target: { value: '1500' } });
    expect(saveRoiAnalysisAction).not.toHaveBeenCalled();
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText('Saved draft - revision 1');
    let saved = vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as {
      payload: ReturnType<typeof make>;
    };
    expect(saved.payload.input.income?.monthlyRent).toBe(1000);
    expect(saved.payload.scenarios).toEqual([]);
    // The simulation survives the save untouched.
    expect(rentField().value).toBe('1500');
    // A case is made separately on Compare; the what-if is not copied into it.
    addScenario('Higher rent');
    const caseRent = () =>
      document.getElementById('scenarios.0.overrides.income.monthlyRent') as HTMLInputElement;
    expect(caseRent().value).toBe('');
    fireEvent.change(caseRent(), { target: { value: '1400' } });
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText('Saved draft - revision 2');
    saved = vi.mocked(saveRoiAnalysisAction).mock.calls[1][0] as {
      payload: ReturnType<typeof make>;
    };
    expect(saved.payload.input).toEqual(make().input);
    expect(saved.payload.scenarios).toEqual([
      expect.objectContaining({
        name: 'Higher rent',
        overrides: { income: { monthlyRent: 1400 } },
      }),
    ]);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    // Starting from the saved case copies it; moving a slider never edits the case.
    fireEvent.change(openWhatIf().getByLabelText('Start from'), {
      target: { value: `case:${saved.payload.scenarios[0].id}` },
    });
    expect(rentField().value).toBe('1400');
    expect(visibleStrip().getByRole('status').textContent).toBe(
      'SimulatedWhat if · Higher rent (copy) · 1 change, not saved',
    );
    fireEvent.change(rentField(), { target: { value: '1450' } });
    expect(caseRent().value).toBe('1400');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    fireEvent.click(openWhatIf().getByRole('button', { name: 'Exit what if' }));
    expect(caseRent().value).toBe('1400');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    // Slider input never sent a save request of its own.
    expect(saveRoiAnalysisAction).toHaveBeenCalledTimes(2);
  });

  it('says plainly when a simulation is paused and the figures show the baseline', () => {
    render(
      <WhatIfStatus
        name="What if"
        changes={1}
        simulation={{
          ok: false,
          errors: [{ path: 'financing.loanAmount', message: 'Loan exceeds purchase price' }],
        }}
        onEdit={() => {}}
        onReset={() => {}}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(
      'PausedWhat if · Loan exceeds purchase price. Figures show the baseline.',
    );
  });

  it('closes with Escape back to the trigger, keeps simulating, and Exit restores the baseline', async () => {
    await open();
    openWhatIf();
    fireEvent.change(rentField(), { target: { value: '1300' } });
    fireEvent.keyDown(rentField(), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'What if' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(whatIfTrigger()));
    expect(whatIfTrigger().getAttribute('aria-expanded')).toBe('false');
    expect(strip().length).toBeGreaterThan(0);
    fireEvent.click(openWhatIf().getByRole('button', { name: 'Exit what if' }));
    expect(strip()).toHaveLength(0);
    expect(screen.queryByRole('dialog', { name: 'What if' })).toBeNull();
    expect(rentField()).toBeNull();
  });

  it('never carries one property’s what-if to another', async () => {
    await open();
    openWhatIf();
    fireEvent.change(rentField(), { target: { value: '1400' } });
    fireEvent.click(toolbarButton('Change property'));
    fireEvent.click(screen.getByRole('button', { name: /Property b/ }));
    await screen.findByRole('heading', { name: 'Property b', level: 1 });
    await screen.findByLabelText('Save analysis');
    expect(strip()).toHaveLength(0);
    expect(whatIfTrigger().textContent).not.toMatch(/change/);
    openWhatIf();
    expect(rentField().value).toBe('1000');
    act(() => {
      window.history.replaceState(null, '', '/roi-analysis?property=a');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByRole('heading', { name: 'Property a', level: 1 });
    await screen.findByLabelText('Save analysis');
    expect(strip()).toHaveLength(0);
  });

  it('opens a unit-labelled what-if from Rent analysis and drops the entry from the address', async () => {
    const withUnits = properties.map((p) =>
      p.id === 'a'
        ? { ...p, units: [{ id: 'u3a', number: '3A', status: 'VACANT' }] as never[] }
        : p,
    );
    routeQuery.value = new URLSearchParams('property=a&whatif=rent&unit=u3a&rentChange=240');
    window.history.replaceState(
      null,
      '',
      '/roi-analysis?property=a&whatif=rent&unit=u3a&rentChange=240',
    );
    render(<RoiWorkspace selection={{ ok: true, data: withUnits }} />);
    const dialog = await screen.findByRole('dialog', { name: 'What if' });
    expect(dialog.textContent).toContain(
      'Property a · whole property · From Rent analysis · Unit 3A +$240/mo',
    );
    expect(rentField().value).toBe('1240');
    expect(within(dialog).getByLabelText('Start from').textContent).toContain(
      'Unit 3A at suggested rent',
    );
    expect(window.location.search).toBe('?property=a');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it.each([
    ['an unknown unit', 'whatif=rent&unit=gone&rentChange=240'],
    ['another property’s unit', 'whatif=rent&unit=ub1&rentChange=240'],
    ['a malformed unit', 'whatif=rent&unit=%3Cx%3E&rentChange=240'],
    ['a missing unit', 'whatif=rent&rentChange=240'],
  ])('applies no rent change from Rent analysis for %s', async (_, entry) => {
    const withUnits = properties.map((p) => ({
      ...p,
      units: [{ id: p.id === 'a' ? 'u3a' : 'ub1', number: '1', status: 'VACANT' }] as never[],
    }));
    routeQuery.value = new URLSearchParams(`property=a&${entry}`);
    window.history.replaceState(null, '', `/roi-analysis?property=a&${entry}`);
    render(<RoiWorkspace selection={{ ok: true, data: withUnits }} />);
    const dialog = await screen.findByRole('dialog', { name: 'What if' });
    expect(dialog.textContent).toContain('unit not found in this property, no rent change applied');
    expect(rentField().value).toBe('1000');
    expect(strip()).toHaveLength(0);
    expect(document.body.textContent).toContain(
      'The Rent analysis unit is not part of Property a, so no rent change was applied.',
    );
    expect(window.location.search).toBe('?property=a');
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText('Saved draft - revision 1');
    const saved = vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as {
      payload: ReturnType<typeof make>;
    };
    expect(saved.payload.input).toEqual(make().input);
    expect(saved.payload.scenarios).toEqual([]);
  });

  it('keeps Exit and Sensitivity on the current simulation through edits, cases, reset and exit', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Charts' }));
    const exitPanel = () => document.getElementById('roi-chart-panel-exit')!;
    const sensitivityPanel = () => document.getElementById('roi-chart-panel-sensitivity')!;
    const holdField = () =>
      document.getElementById('whatif.appreciationExit.holdingPeriodYears') as HTMLInputElement;
    // The rent row marked Base in the exact sensitivity grid.
    const baseRent = () =>
      within(sensitivityPanel())
        .getByText('Base', { selector: 'small' })
        .closest('tr')!
        .querySelector('th')!.textContent;
    const baselineExit = exitPanel().textContent;
    expect(baselineExit).toContain('View sale statement, year 1');
    expect(baseRent()).toBe('$1,000.00');
    // A local exit probe never outlives the assumptions it ran against.
    fireEvent.click(screen.getByText('Try another exit', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('Probe exit year'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update exit comparison', hidden: true }));
    expect(exitPanel().textContent).toContain('Showing probe');
    // Both panels stay mounted (Exit is hidden while Equity shows) and follow each edit.
    openWhatIf();
    fireEvent.change(holdField(), { target: { value: '3' } });
    fireEvent.change(rentField(), { target: { value: '1500' } });
    expect(exitPanel().textContent).toContain('View sale statement, year 3');
    expect(exitPanel().textContent).not.toContain('Showing probe');
    expect(baseRent()).toBe('$1,500.00');
    fireEvent.change(rentField(), { target: { value: '1200' } });
    expect(baseRent()).toBe('$1,200.00');
    // Reset in the panel, then a preset start, then Reset from the status line.
    fireEvent.click(openWhatIf().getByRole('button', { name: 'Reset to baseline' }));
    expect(exitPanel().textContent).toBe(baselineExit);
    expect(baseRent()).toBe('$1,000.00');
    fireEvent.change(openWhatIf().getByLabelText('Start from'), {
      target: { value: 'preset:Worst Case' },
    });
    expect(exitPanel().textContent).not.toBe(baselineExit);
    fireEvent.click(visibleStrip().getByRole('button', { name: 'Reset to baseline' }));
    expect(exitPanel().textContent).toBe(baselineExit);
    expect(baseRent()).toBe('$1,000.00');
    fireEvent.change(rentField(), { target: { value: '1300' } });
    expect(baseRent()).toBe('$1,300.00');
    fireEvent.click(openWhatIf().getByRole('button', { name: 'Exit what if' }));
    expect(exitPanel().textContent).toBe(baselineExit);
    expect(baseRent()).toBe('$1,000.00');
  });

  it('locks saved-case edits while a save is in flight and keeps them after a failed save', async () => {
    await open();
    addScenario('Higher rent');
    const caseRent = () =>
      document.getElementById('scenarios.0.overrides.income.monthlyRent') as HTMLInputElement;
    fireEvent.change(caseRent(), { target: { value: '1400' } });
    let finish!: (value: Awaited<ReturnType<typeof saveRoiAnalysisAction>>) => void;
    vi.mocked(saveRoiAnalysisAction).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }) as never,
    );
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText(/this case can be edited again when the save finishes/);
    expect(caseRent().disabled).toBe(true);
    expect(scenarioName().disabled).toBe(true);
    // An edit attempted during the request is refused, not silently lost later.
    fireEvent.change(caseRent(), { target: { value: '1900' } });
    expect(caseRent().value).toBe('1400');
    const request = vi.mocked(saveRoiAnalysisAction).mock.calls[0][0] as {
      payload: ReturnType<typeof make>;
      expectedRevision: number;
    };
    await act(async () =>
      finish({
        ok: true,
        data: {
          ...(request as never as object),
          revision: 1,
          missing: [],
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      } as never),
    );
    await screen.findByText('Saved draft - revision 1');
    expect(caseRent().disabled).toBe(false);
    expect(caseRent().value).toBe('1400');
    fireEvent.change(caseRent(), { target: { value: '1600' } });
    vi.mocked(saveRoiAnalysisAction).mockRejectedValueOnce(Error('offline'));
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText('Could not save analysis. Your entries are kept. Try again.');
    expect(caseRent().disabled).toBe(false);
    expect(caseRent().value).toBe('1600');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    fireEvent.change(caseRent(), { target: { value: '1650' } });
    expect(caseRent().value).toBe('1650');
  });

  it('lands a retired Scenarios address on Compare’s saved cases', async () => {
    routeQuery.value = new URLSearchParams('property=a&view=scenarios');
    window.history.replaceState(null, '', '/roi-analysis?property=a&view=scenarios');
    render(<RoiWorkspace selection={{ ok: true, data: properties }} />);
    await screen.findByLabelText('Save analysis');
    expect(screen.getByRole('tab', { name: 'Compare' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('region', { name: 'Saved cases comparison' })).toBeTruthy();
    await waitFor(() => expect(window.location.search).toBe('?property=a&view=compare'));
  });
});

describe('deleting a saved analysis', () => {
  const CREATED = '2026-01-01T00:00:00Z';
  const kept = (revision = 3) => {
    const stored = make();
    stored.scenarios = [{ id: 'one', name: 'Saved case', overrides: {} }];
    return {
      ok: true as const,
      data: {
        ...{ propertyId: 'a', payload: stored, status: 'READY' as const, revision, missing: [] },
        ...{ createdAt: CREATED, updatedAt: CREATED },
      },
    };
  };
  /** Opens an analysis that was saved, until it is deleted. */
  async function saved() {
    let there = true;
    vi.mocked(loadSavedRoiAnalysisAction).mockImplementation(async (id) =>
      there && id === 'a' ? kept() : { ok: true, data: null },
    );
    vi.mocked(deleteRoiAnalysisAction).mockImplementation(async () => {
      there = false;
      return { ok: true, data: null };
    });
    browserParts();
    render(
      <ToastProvider>
        <RoiWorkspace selection={{ ok: true, data: properties }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Property a/ }));
    await screen.findByLabelText('Save analysis');
  }
  const question = () => screen.getByRole('dialog', { name: 'Delete this analysis?' });
  const badge = () => screen.getByRole('heading', { level: 1 }).nextElementSibling?.textContent;
  const entries = () =>
    [...screen.getByRole('group', { name: 'More actions' }).querySelectorAll('button')].map(
      ({ textContent }) => textContent,
    );

  it('asks first, and then starts again from the property', async () => {
    await saved();
    expect(badge()).toBe('Saved · ready');
    fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
    showCase('Saved case');
    fireEvent.click(toolbarButton('Delete analysis'));
    expect(question().textContent).toContain(
      'Its cases, benchmarks and tax estimate go with it. The property stays as it is.',
    );
    await pressButton('Cancel', question());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(deleteRoiAnalysisAction).not.toHaveBeenCalled();
    expect(scenarioName().value).toBe('Saved case');

    fireEvent.click(toolbarButton('Delete analysis'));
    const push = vi.spyOn(window.history, 'pushState');
    await pressButton('Delete', question());
    expect(await screen.findByText('Analysis deleted')).toBeTruthy();
    expect(vi.mocked(deleteRoiAnalysisAction).mock.calls).toEqual([
      [{ propertyId: 'a', expectedRevision: 3, createdAt: CREATED }],
    ]);
    await screen.findByLabelText('Save analysis');
    // Back still leads to the page before this one.
    expect(push).not.toHaveBeenCalled();
    push.mockRestore();
    expect(badge()).toBe('Not saved');
    // Where they were, without what was deleted.
    expect(screen.getByRole('tab', { name: 'Compare' }).getAttribute('aria-selected')).toBe('true');
    expect(scenarioName()).toBeNull();
    expect(entries()).toEqual(['Recalculate', 'Reload saved analysis', 'Change property']);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('More actions');
    // The next one is saved as a new one.
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText('Saved draft - revision 1');
    expect(vi.mocked(saveRoiAnalysisAction).mock.calls[0][0]).toMatchObject({
      expectedRevision: 0,
      createdAt: undefined,
    });
    expect(entries()).toContain('Delete analysis');
  });

  it('isn’t offered before anything was saved', async () => {
    await open();
    expect(entries()).toEqual(['Recalculate', 'Reload saved analysis', 'Change property']);
  });

  it('takes changes nobody saved and a what-if with it', async () => {
    await saved();
    addScenario('Another case');
    openWhatIf();
    fireEvent.click(toolbarButton('Delete analysis'));
    expect(question().textContent).toContain(
      'Its cases, benchmarks and tax estimate go with it, and so do your unsaved changes. The property stays as it is.',
    );
    await pressButton('Delete', question());
    await screen.findByText('Analysis deleted');
    await screen.findByLabelText('Save analysis');
    // They said so already: nobody asks whether to keep them.
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(badge()).toBe('Not saved');
    expect(whatIfTrigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('doesn’t happen when somebody else saved it meanwhile', async () => {
    await saved();
    const refuse = (code: 'CONFLICT' | 'NOT_FOUND') =>
      vi.mocked(deleteRoiAnalysisAction).mockResolvedValueOnce({ ok: false, code });
    refuse('CONFLICT');
    fireEvent.click(toolbarButton('Delete analysis'));
    await pressButton('Delete', question());
    expect((await within(question()).findByRole('alert')).textContent).toContain(
      'This analysis was changed elsewhere. Reload it first.',
    );
    refuse('NOT_FOUND');
    await pressButton('Delete', question());
    await within(question()).findByText(/unavailable or archived/);
    vi.mocked(deleteRoiAnalysisAction).mockRejectedValueOnce(Error('offline'));
    await pressButton('Delete', question());
    await within(question()).findByText('Could not delete the analysis. Try again.');
    await pressButton('Cancel', question());
    expect(badge()).toBe('Saved · ready');
    expect(loadSavedRoiAnalysisAction).toHaveBeenCalledOnce();
  });

  it('never touches the property somebody went to meanwhile', async () => {
    await saved();
    const answer = Promise.withResolvers<{ ok: true; data: null }>();
    vi.mocked(deleteRoiAnalysisAction).mockReturnValueOnce(answer.promise);
    fireEvent.click(toolbarButton('Delete analysis'));
    await pressButton('Delete', question());
    // The browser's own Back and Forward work while the question is open.
    window.history.pushState(null, '', '/roi-analysis?property=b');
    fireEvent(window, new PopStateEvent('popstate'));
    await screen.findByRole('heading', { name: 'Property b', level: 1 });
    await screen.findByLabelText('Save analysis');
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => answer.resolve({ ok: true, data: null }));
    expect(screen.getByRole('heading', { name: 'Property b', level: 1 })).toBeTruthy();
    expect(vi.mocked(loadSavedRoiAnalysisAction).mock.calls).toEqual([['a'], ['b']]);
    expect(await screen.findByText('Analysis deleted')).toBeTruthy();
  });

  it('leaves whoever has it open with what they wrote', async () => {
    await saved();
    addScenario('Mine');
    vi.mocked(saveRoiAnalysisAction).mockResolvedValueOnce({
      ok: false,
      code: 'CONFLICT',
      currentRevision: 0,
    });
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText(
      'This analysis was deleted elsewhere. Save again to keep your version.',
    );
    const names = () =>
      [0, 1].map(
        (index) =>
          (document.getElementById(`scenarios.${index}.name`) as HTMLInputElement | null)?.value,
      );
    expect(names()).toContain('Mine');
    expect(badge()).toBe('Unsaved changes');
    fireEvent.click(toolbarButton('Save draft'));
    await screen.findByText('Saved draft - revision 1');
    const [first, second] = vi
      .mocked(saveRoiAnalysisAction)
      .mock.calls.map(([request]) => request as { expectedRevision: number; createdAt?: string });
    expect(first).toMatchObject({ expectedRevision: 3, createdAt: CREATED });
    expect(second).toMatchObject({ expectedRevision: 0, createdAt: undefined });
    expect(names()).toContain('Mine');
  });

  it('is the way out when it can’t be read any more', async () => {
    browserParts();
    vi.mocked(loadSavedRoiAnalysisAction).mockResolvedValueOnce({
      ok: false,
      code: 'INVALID',
      currentRevision: 7,
    });
    vi.mocked(deleteRoiAnalysisAction).mockResolvedValue({ ok: true, data: null });
    render(<RoiWorkspace selection={{ ok: true, data: properties }} />);
    fireEvent.click(screen.getByRole('button', { name: /Property a/ }));
    const card = await screen.findByRole('alert');
    expect(card.textContent).toContain(
      'What was saved can’t be read any more. Nothing was changed.',
    );
    await pressButton('Delete analysis', card);
    await pressButton('Delete', question());
    await screen.findByLabelText('Save analysis');
    expect(vi.mocked(deleteRoiAnalysisAction).mock.calls).toEqual([
      [{ propertyId: 'a', expectedRevision: 7, createdAt: undefined }],
    ]);
    expect(badge()).toBe('Not saved');
  });

  it('isn’t offered for a property that could not be loaded', async () => {
    await saved();
    vi.mocked(loadSavedRoiAnalysisAction).mockRejectedValueOnce(Error('offline'));
    window.history.pushState(null, '', '/roi-analysis?property=b');
    fireEvent(window, new PopStateEvent('popstate'));
    const card = await screen.findByRole('alert');
    expect(card.textContent).toContain('Could not load analysis. Retry loading this property.');
    // The one before it was saved, and nobody knows about this one.
    expect(screen.queryByRole('button', { name: 'Delete analysis' })).toBeNull();
  });

  it('isn’t the way out when the property itself is gone', async () => {
    vi.mocked(loadSavedRoiAnalysisAction).mockResolvedValueOnce({ ok: false, code: 'NOT_FOUND' });
    render(<RoiWorkspace selection={{ ok: true, data: properties }} />);
    fireEvent.click(screen.getByRole('button', { name: /Property a/ }));
    const card = await screen.findByRole('alert');
    expect(card.textContent).toContain('This property is unavailable or archived.');
    expect(within(card).queryByRole('button', { name: 'Delete analysis' })).toBeNull();
  });
});
