'use client';

import { useState } from 'react';
import { Field, FormRow, Input, Select } from '@/components/ui';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  type ExpenseProblems,
} from '@/lib/expenses/core';
import type { ExpenseView } from '@/lib/expenses/view';
import { formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import type { MortgageProblems } from '@/lib/mortgages/core';
import type { MortgageView } from '@/lib/mortgages/view';

const typed = (cents?: number) => (cents === undefined ? '' : formatMoney(cents).slice(1));

/** Everything about a cost but the property it is for. */
export function ExpenseFields({
  expense,
  day,
  problems,
}: {
  expense?: ExpenseView;
  /** The day a new one is most likely of, when that isn't today. */
  day?: string;
  problems: ExpenseProblems;
}) {
  const [today] = useState(() => localToday());
  return (
    <>
      <Field label="Category" error={problems.category}>
        <Select name="category" defaultValue={expense?.category ?? ''} required>
          <option value="" disabled>
            Choose a category
          </option>
          {EXPENSE_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {EXPENSE_CATEGORY_LABELS[category]}
            </option>
          ))}
        </Select>
      </Field>
      <FormRow>
        <Field label="Amount" error={problems.amount}>
          <Input
            name="amount"
            inputMode="decimal"
            placeholder="250.00"
            autoComplete="off"
            defaultValue={typed(expense?.amountCents)}
            required
          />
        </Field>
        <Field label="Date" error={problems.occurredOn}>
          <Input
            name="occurredOn"
            type="date"
            defaultValue={expense?.day ?? day ?? today}
            required
          />
        </Field>
      </FormRow>
      <Field label="Vendor" optional error={problems.vendor}>
        <Input
          name="vendor"
          autoComplete="off"
          maxLength={80}
          defaultValue={expense?.vendor ?? ''}
        />
      </Field>
      <Field label="Description" optional error={problems.description}>
        <Input
          name="description"
          autoComplete="off"
          maxLength={500}
          defaultValue={expense?.description ?? ''}
        />
      </Field>
    </>
  );
}

/** Everything about a loan but the property it is for. */
export function MortgageFields({
  mortgage,
  problems,
}: {
  mortgage?: MortgageView;
  problems: MortgageProblems;
}) {
  return (
    <>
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
            defaultValue={typed(mortgage?.monthlyCents)}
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
          <Input name="lastPaymentOn" type="date" defaultValue={mortgage?.lastPaymentOn ?? ''} />
        </Field>
      </FormRow>
    </>
  );
}
