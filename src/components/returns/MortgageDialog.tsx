'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { removeMortgageAction, saveMortgageAction } from '@/app/(manager)/returns/actions';
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  FormRow,
  Input,
  Select,
  useToast,
} from '@/components/ui';
import { formatMoney } from '@/lib/ledger/statement';
import type { MortgageProblems } from '@/lib/mortgages/core';
import type { MortgageProperty, MortgageView } from './mortgage-view';
import styles from './mortgages.module.css';

const never = () => () => {};

/** The address without its request for this form, if it has one. */
function withoutRequest(): string | null {
  const { pathname, searchParams, hash } = new URL(window.location.href);
  if (!searchParams.has('mortgage')) return null;
  searchParams.delete('mortgage');
  return `${pathname}${searchParams.size ? `?${searchParams}` : ''}${hash}`;
}

/** Enters what is paid on a loan, or puts it right. Rendered only while it is open. */
export function MortgageDialog({
  mortgage,
  properties,
  onClose,
}: {
  mortgage?: MortgageView;
  properties: MortgageProperty[];
  onClose: () => void;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const toast = useToast();
  const [problems, setProblems] = useState<MortgageProblems>({});
  const [message, setMessage] = useState('');
  const [removing, setRemoving] = useState(false);
  const [pending, start] = useTransition();
  const inBrowser = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const only = properties.length === 1 ? properties[0] : undefined;
  const property = mortgage ? { id: mortgage.propertyId, name: mortgage.propertyName } : only;

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);

  // Either way the address stops asking for the form, so that reloading does not open it again.
  const close = () => {
    const address = withoutRequest();
    if (address) window.history.replaceState(null, '', address);
    onClose();
  };
  const done = (result: string) => {
    onClose();
    toast.success(result);
    // By the router here: a refresh right after replaceState never reaches the page.
    const address = withoutRequest();
    if (address) router.replace(address, { scroll: false });
    router.refresh();
  };
  const save = (data: FormData) =>
    start(async () => {
      setMessage('');
      try {
        const saved = await saveMortgageAction(mortgage?.id ?? null, data);
        if (!('problems' in saved)) return done(mortgage ? 'Mortgage saved' : 'Mortgage added');
        setProblems(saved.problems);
        setMessage(saved.message ?? '');
      } catch {
        setMessage('The mortgage could not be saved. Try again.');
      }
    });
  const remove = () =>
    start(async () => {
      setMessage('');
      try {
        await removeMortgageAction(mortgage!.id);
        return done('Mortgage removed');
      } catch {
        setMessage('The mortgage could not be removed. Try again.');
      }
      setRemoving(false);
    });

  if (!inBrowser) return null;
  return createPortal(
    <>
      <Dialog
        open
        onClose={close}
        title={mortgage ? 'Edit mortgage' : 'Add mortgage'}
        footer={
          <>
            {mortgage && (
              <Button
                variant="danger"
                className={styles.remove}
                disabled={pending}
                onClick={() => setRemoving(true)}
              >
                Remove
              </Button>
            )}
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" form={formId} variant="primary" disabled={pending}>
              {pending ? 'Saving…' : mortgage ? 'Save' : 'Add mortgage'}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          ref={form}
          className="form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save(new FormData(event.currentTarget));
          }}
        >
          {message && <Alert tone="error">{message}</Alert>}
          {property ? (
            <p className={styles.property}>
              {property.name}
              <input type="hidden" name="propertyId" value={property.id} />
            </p>
          ) : (
            <Field label="Property" error={problems.propertyId}>
              <Select name="propertyId" defaultValue="" required>
                <option value="" disabled>
                  Choose a property
                </option>
                {properties.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <FormRow>
            <Field
              label="Monthly payment"
              hint="Principal and interest only"
              error={problems.monthlyPayment}
            >
              <Input
                name="monthlyPayment"
                inputMode="decimal"
                placeholder="1,850.00"
                autoComplete="off"
                defaultValue={mortgage ? formatMoney(mortgage.monthlyCents).slice(1) : ''}
                required
              />
            </Field>
            <Field label="Lender" optional error={problems.lender}>
              <Input
                name="lender"
                autoComplete="off"
                maxLength={80}
                defaultValue={mortgage?.lender ?? ''}
              />
            </Field>
          </FormRow>
          <FormRow>
            <Field label="First payment" error={problems.firstPaymentOn}>
              <Input
                name="firstPaymentOn"
                type="date"
                defaultValue={mortgage?.firstPaymentOn ?? ''}
                required
              />
            </Field>
            <Field label="Last payment" optional error={problems.lastPaymentOn}>
              <Input
                name="lastPaymentOn"
                type="date"
                defaultValue={mortgage?.lastPaymentOn ?? ''}
              />
            </Field>
          </FormRow>
        </form>
      </Dialog>
      {mortgage && (
        <ConfirmDialog
          open={removing}
          onClose={() => setRemoving(false)}
          title="Remove this mortgage?"
          description="Past months no longer count its payments either."
          confirmLabel={pending ? 'Removing…' : 'Remove'}
          pending={pending}
          onConfirm={remove}
        />
      )}
    </>,
    document.body,
  );
}
