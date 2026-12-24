'use client';

import { startTransition, useActionState, useEffect, useId, useRef } from 'react';
import { Alert, Button, Dialog, Field, FormRow, Input, useToast } from '@/components/ui';
import { createUnitAction, type FormState } from '../actions';
import { FieldError } from './FieldError';

const empty: FormState = {};

/** Adds a unit. On the page only while it is open, so it always starts empty. */
export function AddUnitForm({ propertyId, onClose }: { propertyId: string; onClose: () => void }) {
  const [state, action, pending] = useActionState(createUnitAction, empty);
  const form = useRef<HTMLFormElement>(null);
  const e = state.errors ?? {};
  const formId = useId();
  const toast = useToast();

  useEffect(() => {
    if (state.ok) {
      toast.success('Unit added');
      onClose();
    } else form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state, toast, onClose]);

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add unit"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} variant="primary" disabled={pending}>
            {pending ? 'Saving…' : 'Save unit'}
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
          // Sent from here instead of by the form's action, which would empty the fields.
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          startTransition(() => action(data));
        }}
      >
        <input type="hidden" name="propertyId" value={propertyId} />

        {state.message && <Alert tone={state.ok ? 'success' : 'warning'}>{state.message}</Alert>}
        <FormRow>
          <Field label="Unit number">
            <Input
              name="number"
              placeholder="6A"
              required
              style={{ minWidth: 0 }}
              aria-invalid={!!e.number}
              aria-describedby={e.number ? `${formId}-number-error` : undefined}
            />
            <FieldError id={`${formId}-number-error`} message={e.number} />
          </Field>
          <Field label="Monthly rent">
            <Input
              name="listedRent"
              placeholder="$1,750"
              inputMode="decimal"
              style={{ minWidth: 0, width: '100%' }}
              aria-invalid={!!e.listedRent}
              aria-describedby={e.listedRent ? `${formId}-listedRent-error` : undefined}
            />
            <FieldError id={`${formId}-listedRent-error`} message={e.listedRent} />
          </Field>
        </FormRow>
        <FormRow>
          <Field label="Bedrooms">
            <Input
              name="bedrooms"
              type="number"
              min={0}
              defaultValue={2}
              style={{ minWidth: 0, width: '100%' }}
              aria-invalid={!!e.bedrooms}
              aria-describedby={e.bedrooms ? `${formId}-bedrooms-error` : undefined}
            />
            <FieldError id={`${formId}-bedrooms-error`} message={e.bedrooms} />
          </Field>
          <Field label="Bathrooms">
            <Input
              name="bathrooms"
              type="number"
              min={0}
              step={0.5}
              defaultValue={1}
              style={{ minWidth: 0, width: '100%' }}
              aria-invalid={!!e.bathrooms}
              aria-describedby={e.bathrooms ? `${formId}-bathrooms-error` : undefined}
            />
            <FieldError id={`${formId}-bathrooms-error`} message={e.bathrooms} />
          </Field>
        </FormRow>
      </form>
    </Dialog>
  );
}
