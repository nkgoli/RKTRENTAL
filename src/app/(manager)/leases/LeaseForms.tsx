'use client';

import {
  createContext,
  useActionState,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type RefObject,
} from 'react';
import { Alert, Button } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useEarly } from '@/components/ui/early';
import { saveLeaseAction, type LeaseFormState } from './actions';
import {
  activateDetailLeaseAction,
  editDetailTermsAction,
  recordDetailNoticeAction,
  terminateDetailLeaseAction,
} from './[id]/actions';
import { endOptionDates } from '@/lib/lease-create/validation';
import type { LeavingDates } from '@/lib/leases/close';
import { leaseResultMessages, type LeaseReturnScope } from './[id]/feedback';
import { RemoveNotice } from './Ended';
import { LeavingDate } from './LeavingDate';
import styles from './[id]/lease-detail.module.css';

const initial: LeaseFormState = {};

/** Closes the surrounding FormDisclosure; null when a form is rendered on its own. */
const DisclosureClose = createContext<(() => void) | null>(null);

/**
 * A card's "Edit terms" / "Record notice" button: opening it swaps the card's facts for the form
 * (the card hides its facts while open). It is a native disclosure, so it works before hydration.
 */
export function FormDisclosure({
  label,
  open = false,
  children,
}: {
  label: string;
  open?: boolean;
  children: ReactNode;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const userOpened = useRef(false);
  const close = () => {
    if (details.current) details.current.open = false;
    summary.current?.focus();
  };
  return (
    <details
      ref={details}
      className={styles.disclosure}
      open={open}
      onToggle={(event) => {
        // The summary hides while open, so move focus into the form the manager just opened.
        if (!event.currentTarget.open || !userOpened.current) return;
        userOpened.current = false;
        event.currentTarget
          .querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea')
          ?.focus();
      }}
    >
      <summary
        ref={summary}
        className="btn btn-secondary btn-sm"
        onClick={() => (userOpened.current = true)}
      >
        {label}
      </summary>
      <div className={styles.disclosureBody}>
        <DisclosureClose.Provider value={close}>{children}</DisclosureClose.Provider>
      </div>
    </details>
  );
}

/** Cancel (or Done after a save) for a form inside a FormDisclosure. */
function CloseButton({
  done,
  disabled,
  onClose,
}: {
  done: boolean;
  disabled: boolean;
  onClose: () => void;
}) {
  const close = useContext(DisclosureClose);
  if (!close) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled}
      onClick={() => {
        onClose();
        close();
      }}
    >
      {done ? 'Done' : 'Cancel'}
    </Button>
  );
}

/** A money input with a "$" adornment; the symbol is decorative, the value stays as typed. */
function MoneyInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span className={styles.adorned}>
      <span className={styles.prefix} aria-hidden="true">
        $
      </span>
      <input inputMode="decimal" {...props} />
    </span>
  );
}

function FormFeedback({ state }: { state: LeaseFormState }) {
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.message && !state.ok) feedback.current?.focus();
  }, [state]);
  return state.message ? (
    <div ref={feedback} tabIndex={-1}>
      <Alert tone={state.ok ? 'success' : 'error'}>{state.message}</Alert>
    </div>
  ) : null;
}

/**
 * What the fields of a form hold: what the server gave, again whenever it has something new, and
 * what is typed since. That counts from the start, before the page has loaded its script.
 */
function useTyped<Values extends Record<string, string | number>>(
  form: RefObject<HTMLFormElement | null>,
  values: Values,
) {
  const [typed, setTyped] = useState(values);
  const given = JSON.stringify(values);
  const shown = useRef(given);
  useEffect(() => {
    if (shown.current === given) return;
    shown.current = given;
    setTyped(JSON.parse(given) as Values);
  }, [given]);
  useEarly(form, (early) =>
    setTyped((now) => {
      const held = Object.entries(now).map(([name, value]) => {
        const text = early.get(name);
        if (typeof text !== 'string') return [name, value];
        return [name, typeof value === 'number' ? Number(text) : text];
      });
      return Object.fromEntries(held) as Values;
    }),
  );
  return [typed, setTyped] as const;
}

export type TermValues = {
  startDate: string;
  endDate: string;
  monthlyRent: string;
  deposit: string;
  lateFee: string;
  graceDays: number;
};

export function TermFields({
  form,
  values,
  errors = {},
  monthlyDueDay,
}: {
  form: RefObject<HTMLFormElement | null>;
  values: TermValues;
  errors?: Record<string, string>;
  /** Of a lease without an end, which goes from month to month: the day its rent is due. */
  monthlyDueDay?: number;
}) {
  const fieldId = useId();
  const [draft, setDraft] = useTyped(form, values);
  // The end date it is stored with only closes its first month.
  const firstMonthEnd =
    draft.startDate === values.startDate
      ? values.endDate
      : endOptionDates(draft.startDate, monthlyDueDay).monthToMonth;
  return (
    <>
      <div className="form-row">
        <label className="field">
          Start date
          <input
            name="startDate"
            type="date"
            value={draft.startDate}
            onChange={(event) => setDraft({ ...draft, startDate: event.target.value })}
            required
            aria-invalid={!!errors.startDate}
            aria-describedby={errors.startDate ? fieldId + '-startDate-error' : undefined}
          />
          {errors.startDate && (
            <small id={fieldId + '-startDate-error'} role="alert">
              {errors.startDate}
            </small>
          )}
        </label>
        {monthlyDueDay ? (
          <input type="hidden" name="endDate" value={firstMonthEnd} />
        ) : (
          <label className="field">
            End date
            <input
              name="endDate"
              type="date"
              value={draft.endDate}
              onChange={(event) => setDraft({ ...draft, endDate: event.target.value })}
              required
              aria-invalid={!!errors.endDate}
              aria-describedby={errors.endDate ? fieldId + '-endDate-error' : undefined}
            />
            {errors.endDate && (
              <small id={fieldId + '-endDate-error'} role="alert">
                {errors.endDate}
              </small>
            )}
          </label>
        )}
      </div>
      <div className="form-row">
        <label className="field">
          Monthly rent
          <MoneyInput
            name="monthlyRent"
            value={draft.monthlyRent}
            onChange={(event) => setDraft({ ...draft, monthlyRent: event.target.value })}
            required
            aria-invalid={!!errors.monthlyRent}
            aria-describedby={errors.monthlyRent ? fieldId + '-monthlyRent-error' : undefined}
          />
          {errors.monthlyRent && (
            <small id={fieldId + '-monthlyRent-error'} role="alert">
              {errors.monthlyRent}
            </small>
          )}
        </label>
        <label className="field">
          Security deposit
          <MoneyInput
            name="deposit"
            value={draft.deposit}
            onChange={(event) => setDraft({ ...draft, deposit: event.target.value })}
            required
            aria-invalid={!!errors.deposit}
            aria-describedby={errors.deposit ? fieldId + '-deposit-error' : undefined}
          />
          {errors.deposit && (
            <small id={fieldId + '-deposit-error'} role="alert">
              {errors.deposit}
            </small>
          )}
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          Late fee
          <MoneyInput
            name="lateFee"
            value={draft.lateFee}
            onChange={(event) => setDraft({ ...draft, lateFee: event.target.value })}
            aria-invalid={!!errors.lateFee}
            aria-describedby={errors.lateFee ? fieldId + '-lateFee-error' : undefined}
          />
          {errors.lateFee && (
            <small id={fieldId + '-lateFee-error'} role="alert">
              {errors.lateFee}
            </small>
          )}
        </label>
        <label className="field">
          <span>
            Grace period<span className={styles.srOnly}> (days)</span>
          </span>
          <span className={styles.adorned}>
            <input
              name="graceDays"
              type="number"
              min="0"
              max="31"
              value={draft.graceDays}
              onChange={(event) => setDraft({ ...draft, graceDays: Number(event.target.value) })}
              aria-invalid={!!errors.graceDays}
              aria-describedby={errors.graceDays ? fieldId + '-graceDays-error' : undefined}
            />
            <span className={styles.suffix} aria-hidden="true">
              days
            </span>
          </span>
          {errors.graceDays && (
            <small id={fieldId + '-graceDays-error'} role="alert">
              {errors.graceDays}
            </small>
          )}
        </label>
      </div>
    </>
  );
}

export function NewLeaseForm({
  units,
  tenants,
  renewId,
  values,
}: {
  units: { id: string; label: string }[];
  tenants: { id: string; name: string }[];
  renewId?: string;
  values: TermValues;
}) {
  const [state, action, pending] = useActionState(saveLeaseAction, initial);
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} className="form" action={action} noValidate>
      {renewId && <input type="hidden" name="renewId" value={renewId} />}
      {state.message && <Alert tone="warning">{state.message}</Alert>}
      {!renewId && (
        <>
          <div className="form-row">
            <label className="field">
              Property / unit
              <select name="unitId" required aria-invalid={!!state.errors?.unitId}>
                <option value="">Select a unit</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
              {state.errors?.unitId && <small role="alert">{state.errors.unitId}</small>}
            </label>
            <label className="field">
              Tenant
              <select name="tenantId" required aria-invalid={!!state.errors?.tenantId}>
                <option value="">Select a tenant</option>
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              {state.errors?.tenantId && <small role="alert">{state.errors.tenantId}</small>}
            </label>
          </div>
        </>
      )}
      <TermFields form={form} values={values} errors={state.errors} />
      {!renewId && (
        <label className="field">
          Lease status
          <select name="status" defaultValue="DRAFT">
            <option value="DRAFT">Draft</option>
            <option value="ACTIVE">Active</option>
          </select>
        </label>
      )}
      <Button type="submit" variant="primary" disabled={pending} aria-busy={pending}>
        {pending ? 'Saving…' : renewId ? 'Create renewal draft' : 'Create lease'}
      </Button>
    </form>
  );
}

export function EditTermsForm({
  leaseId,
  values,
  monthlyDueDay,
  returnScope,
  saved = false,
  signed = false,
}: {
  leaseId: string;
  values: TermValues;
  monthlyDueDay?: number;
  returnScope?: LeaseReturnScope;
  saved?: boolean;
  /** Somebody has signed the lease as it is. */
  signed?: boolean;
}) {
  const [state, action, pending] = useActionState(
    editDetailTermsAction,
    saved ? { ok: true, message: leaseResultMessages.terms } : initial,
  );
  // Cancel restores the saved values and clears the last result.
  const [round, setRound] = useState(0);
  const [cleared, setCleared] = useState<LeaseFormState | null>(null);
  const shown = state === cleared ? initial : state;
  const form = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={form}
      className="form"
      action={action}
      noValidate
      id="edit-terms"
      aria-label="Edit lease terms"
    >
      <input type="hidden" name="leaseId" value={leaseId} />
      <input type="hidden" name="returnScope" value={returnScope ?? ''} />
      <FormFeedback state={shown} />
      <TermFields
        key={round}
        form={form}
        values={values}
        errors={shown.errors}
        monthlyDueDay={monthlyDueDay}
      />
      {signed && <p className={styles.formNote}>A change has to be signed by everyone again.</p>}
      <div className={styles.formActions}>
        <CloseButton
          done={Boolean(shown.ok)}
          disabled={pending}
          onClose={() => {
            setRound((value) => value + 1);
            setCleared(state);
          }}
        />
        <Button type="submit" variant="primary" disabled={pending} aria-busy={pending}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );
}

const STATUS_ACTIONS = {
  activate: {
    label: 'Activate lease',
    pending: 'Activating…',
    title: 'Activate this lease?',
    description: 'The unit is marked occupied and move-in charges are added.',
  },
  terminate: {
    label: 'Terminate lease',
    pending: 'Terminating…',
    title: 'Terminate this lease?',
    description: 'Unpaid rent for later days comes off.',
  },
  discard: {
    label: 'Discard draft',
    pending: 'Discarding…',
    title: 'Discard this draft?',
    description: 'It was sent for signature before, so the sent copy is kept.',
  },
} as const;

/** Starts a draft that was not written in the builder, ends a lease, or closes a sent draft. */
export function LeaseStatusActions({
  leaseId,
  does,
  left,
  returnScope,
  placeLabel,
}: {
  leaseId: string;
  does: keyof typeof STATUS_ACTIONS;
  /** The days a lease that has started can have ended on. */
  left?: LeavingDates | null;
  returnScope?: LeaseReturnScope;
  placeLabel: string;
}) {
  const [state, act, pending] = useActionState(
    does === 'activate' ? activateDetailLeaseAction : terminateDetailLeaseAction,
    initial,
  );
  const [confirming, setConfirming] = useState(false);
  const [dismissed, setDismissed] = useState(initial);
  const { label, title, description, pending: doing } = STATUS_ACTIONS[does];
  // Before its first day there is no rent for later.
  const says = does !== 'terminate' || left ? description : null;
  const shown = state === dismissed ? initial : state;
  const problem = !shown.ok && !shown.errors?.left ? shown.message : undefined;
  return (
    <>
      <Button
        type="button"
        variant={does === 'activate' ? 'secondary' : 'ghost'}
        size="sm"
        className={does === 'activate' ? undefined : styles.ending}
        onClick={() => setConfirming(true)}
      >
        {label}
      </Button>
      <ConfirmDialog
        open={confirming}
        onClose={() => {
          if (pending) return;
          setDismissed(state);
          setConfirming(false);
        }}
        title={title}
        description={
          <>
            <strong>{placeLabel}</strong>
            {says && (
              <>
                <br />
                {says}
              </>
            )}
          </>
        }
        confirmLabel={pending ? doing : label}
        tone={does === 'activate' ? 'primary' : 'danger'}
        pending={pending}
        action={act}
        fields={{ leaseId, returnScope: returnScope ?? '' }}
      >
        {problem && <Alert tone="error">{problem}</Alert>}
        {left && <LeavingDate label="Last day" dates={left} error={shown.errors?.left} />}
      </ConfirmDialog>
    </>
  );
}

export function NoticeForm({
  leaseId,
  noticeGivenAt,
  moveOutDate,
  returnScope,
  placeLabel,
  saved = false,
}: {
  leaseId: string;
  noticeGivenAt: string;
  moveOutDate: string;
  returnScope?: LeaseReturnScope;
  placeLabel: string;
  saved?: boolean;
}) {
  const close = useContext(DisclosureClose);
  const [state, action, pending] = useActionState(
    recordDetailNoticeAction,
    saved ? { ok: true, message: leaseResultMessages.notice } : initial,
  );
  const fieldId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [dates, setDates] = useTyped(form, { noticeGivenAt, moveOutDate });
  // Cancel restores the recorded dates and clears the last result.
  const [cleared, setCleared] = useState<LeaseFormState | null>(null);
  const shown = state === cleared ? initial : state;
  return (
    <form
      ref={form}
      className="form"
      action={action}
      noValidate
      id="lease-notice"
      aria-label="Notice and move-out"
    >
      <input type="hidden" name="leaseId" value={leaseId} />
      <input type="hidden" name="returnScope" value={returnScope ?? ''} />
      <FormFeedback state={shown} />
      <div className="form-row">
        <label className="field">
          Notice given
          <input
            name="noticeGivenAt"
            type="date"
            value={dates.noticeGivenAt}
            onChange={(event) => setDates({ ...dates, noticeGivenAt: event.target.value })}
            required
            aria-invalid={!!shown.errors?.noticeGivenAt}
            aria-describedby={shown.errors?.noticeGivenAt ? fieldId + '-notice-error' : undefined}
          />
          {shown.errors?.noticeGivenAt && (
            <small id={fieldId + '-notice-error'} role="alert">
              {shown.errors.noticeGivenAt}
            </small>
          )}
        </label>
        <label className="field">
          Planned move-out
          <input
            name="moveOutDate"
            type="date"
            value={dates.moveOutDate}
            onChange={(event) => setDates({ ...dates, moveOutDate: event.target.value })}
            aria-invalid={!!shown.errors?.moveOutDate}
            aria-describedby={shown.errors?.moveOutDate ? fieldId + '-moveout-error' : undefined}
          />
          {shown.errors?.moveOutDate && (
            <small id={fieldId + '-moveout-error'} role="alert">
              {shown.errors.moveOutDate}
            </small>
          )}
        </label>
      </div>
      <div className={styles.formActions}>
        {(noticeGivenAt || moveOutDate) && (
          <RemoveNotice
            leaseId={leaseId}
            placeLabel={placeLabel}
            className={styles.apart}
            onDone={() => {
              setCleared(state);
              close?.();
            }}
          />
        )}
        <CloseButton
          done={Boolean(shown.ok)}
          disabled={pending}
          onClose={() => {
            setDates({ noticeGivenAt, moveOutDate });
            setCleared(state);
          }}
        />
        <Button type="submit" variant="primary" disabled={pending} aria-busy={pending}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );
}
