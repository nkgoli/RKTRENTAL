import type { Applicant } from '@/lib/leasing/types';
import { Check, Field, FormRow, Input, Select } from '@/components/ui';
import { localToday } from '@/lib/local-day';

export type ReportFacts = Pick<Applicant, 'name' | 'incomeCents' | 'credit'> &
  Pick<Applicant, 'background' | 'evictions'>;
export type ReportProblems = Partial<Record<'income' | 'credit' | 'agreed' | 'madeOn', string>>;

/** What a screening report from outside the app says about somebody. */
export function ReportFields({
  facts: { name, incomeCents, credit, background, evictions },
  made,
  asks,
  problems,
}: {
  facts: ReportFacts;
  /** The day of a report that is there already. */
  made?: string | null;
  /** They have agreed to no report yet. */
  asks: boolean;
  problems: ReportProblems;
}) {
  return (
    <>
      <FormRow>
        <Field label="Monthly income" error={problems.income}>
          <Input
            name="income"
            inputMode="decimal"
            autoComplete="off"
            placeholder="5,200"
            defaultValue={incomeCents === null ? '' : (incomeCents / 100).toLocaleString('en-US')}
          />
        </Field>
        <Field label="Credit score" error={problems.credit}>
          <Input
            name="credit"
            inputMode="numeric"
            autoComplete="off"
            placeholder="700"
            defaultValue={credit ?? ''}
          />
        </Field>
      </FormRow>
      <FormRow>
        <Finding name="background" label="Background" found={background} />
        <Finding name="evictions" label="Evictions" found={evictions} />
      </FormRow>
      <FormRow>
        <Field label="Report date" error={problems.madeOn}>
          <Input name="madeOn" type="date" defaultValue={made ?? localToday()} required />
        </Field>
      </FormRow>
      {asks && (
        <div>
          <Check
            name="agreed"
            label={`${name} agreed to a screening report`}
            aria-invalid={problems.agreed ? true : undefined}
          />
          {problems.agreed && (
            <span className="field-error" role="alert">
              {problems.agreed}
            </span>
          )}
        </div>
      )}
    </>
  );
}

const Finding = ({
  name,
  label,
  found,
}: {
  name: string;
  label: string;
  found: Applicant['background'];
}) => (
  <Field label={label}>
    <Select name={name} defaultValue={found ?? ''}>
      <option value="">Not checked</option>
      <option value="clear">Clear</option>
      <option value="review">Review</option>
    </Select>
  </Field>
);
