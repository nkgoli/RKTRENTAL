'use client';

import { saveBuildingAction, saveInterestAction } from '@/app/(manager)/taxes/actions';
import { dollars } from '@/lib/homes/look';
import { formatMonth } from '@/lib/properties/format';
import { interestOf, type TaxBooks } from '@/lib/taxes/core';
import { interestField, type BuildingProblems, type InterestProblems } from '@/lib/taxes/input';
import { EntryForm } from '../look/EntryForm';
import look from '../look/look.module.css';
import { typed } from '../returns/fields';
import { Field, Input } from '../ui';

type Common = { book: TaxBooks; done: () => void; cancel: () => void };

/** What each lender reports for a year. Left empty, it is worked out from the loan. */
export function InterestForm({
  book,
  year,
  today,
  ...ways
}: Common & { year: string; today: string }) {
  const loans = book.loans.filter((loan) => interestOf(book, loan, year, today));
  return (
    <EntryForm<InterestProblems>
      noun="interest"
      title={`Mortgage interest ${year}`}
      id={book.id}
      onSave={saveInterestAction}
      {...ways}
    >
      {(problems) => (
        <>
          <input type="hidden" name="year" value={year} />
          {loans.map((loan) => {
            const field = interestField(loan.id);
            const since = loans.length > 1 && loan.firstPaymentOn;
            const guess = interestOf(book, { ...loan, interest: {} }, year, today)?.cents;
            return (
              <Field
                key={loan.id}
                label={`${loan.lender || 'Loan'}${since ? `, since ${formatMonth(new Date(since))}` : ''}`}
                hint={`On Form 1098${guess ? `. Estimate: ${dollars(guess)}` : ''}`}
                error={problems[field]}
              >
                <Input
                  name={field}
                  inputMode="decimal"
                  autoComplete="off"
                  defaultValue={typed(loan.interest[year])}
                />
              </Field>
            );
          })}
        </>
      )}
    </EntryForm>
  );
}

/** What a building is written off from. */
export function DepreciationForm({ book, ...ways }: Common) {
  return (
    <EntryForm<BuildingProblems>
      noun="depreciation"
      id={book.id}
      onSave={saveBuildingAction}
      {...ways}
    >
      {(problems) => (
        <>
          <Field
            label="Building value"
            hint="Price and closing costs, without the land"
            error={problems.buildingValue}
          >
            <Input
              name="buildingValue"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={typed(book.buildingCents)}
            />
          </Field>
          <div className={book.archivedOn ? look.two : undefined}>
            <Field label="Up for rent since" error={problems.rentedSince}>
              <Input name="rentedSince" type="date" defaultValue={book.rentedSince ?? ''} />
            </Field>
            {book.archivedOn && (
              <Field label="Up for rent until" error={problems.rentedUntil}>
                <Input name="rentedUntil" type="date" defaultValue={book.archivedOn} />
              </Field>
            )}
          </div>
        </>
      )}
    </EntryForm>
  );
}
