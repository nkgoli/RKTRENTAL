import type { ReactNode } from 'react';
import { typed } from '@/components/returns/fields';
import { Field, FormRow, Input, Textarea } from '@/components/ui';
import type { ApplicationEntry, ApplicationProblems } from '@/lib/applications/fields';
import { localToday } from '@/lib/local-day';

/** What an application says, as somebody in the office types it. */
export function ApplicationFields({
  entry,
  problems,
  children,
}: {
  /** Null for a new one. */
  entry: ApplicationEntry | null;
  problems: ApplicationProblems;
  /** The home it is for. */
  children: ReactNode;
}) {
  return (
    <>
      <Field label="Full name" error={problems.name}>
        <Input
          name="name"
          autoComplete="off"
          maxLength={120}
          defaultValue={entry?.name}
          data-autofocus=""
          required
        />
      </Field>
      <FormRow>
        <Field label="Email" optional error={problems.email}>
          <Input
            name="email"
            type="email"
            autoComplete="off"
            maxLength={254}
            defaultValue={entry?.email ?? ''}
          />
        </Field>
        <Field label="Phone" optional error={problems.phone}>
          <Input
            name="phone"
            type="tel"
            autoComplete="off"
            maxLength={40}
            defaultValue={entry?.phone ?? ''}
          />
        </Field>
      </FormRow>
      {children}
      <FormRow>
        <Field label="Applied" error={problems.appliedOn}>
          <Input
            name="appliedOn"
            type="date"
            defaultValue={entry?.appliedOn ?? localToday()}
            required
          />
        </Field>
        <Field label="Moving in" optional error={problems.movesIn}>
          <Input name="movesIn" type="date" defaultValue={entry?.movesIn ?? ''} />
        </Field>
      </FormRow>
      <Field label="Monthly income" optional error={problems.income}>
        <Input
          name="income"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={typed(entry?.incomeCents)}
        />
      </Field>
      <Field label="Note" optional error={problems.note}>
        <Textarea name="note" rows={3} defaultValue={entry?.note ?? ''} />
      </Field>
    </>
  );
}
