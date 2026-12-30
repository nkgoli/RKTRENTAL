import type { ExpenseCategoryValue } from '@/lib/expenses/core';
import { addMonths, dayBefore, monthStart, rentOn, rentTerms, type Cents } from '@/lib/ledger/core';
import { currentPerHome, hasStarted, type LeaseTermName } from '@/lib/leases/current';
import { dueByMonth, type LoanTerms } from '@/lib/mortgages/core';
import { readPropertyRoiInputs } from '@/lib/properties/roi-inputs';
import { twelveFrom, type Ahead, type ByMonth } from './year';

/** An active lease, as far as rent goes. */
export type RunningLease = {
  unitId: string;
  monthlyRent: { toString(): string };
  rentDueDay: number;
  rentSteps: unknown;
  rentExtras: unknown;
  startDate: Date;
  endDate: Date;
  term: LeaseTermName;
};

/** The rent of this month and the eleven after it. A lease that comes to its end is taken to go on. */
export function rentAhead(leases: readonly RunningLease[], month: string): ByMonth {
  return Object.fromEntries(
    twelveFrom(month).map((key) => {
      const last = dayBefore(monthStart(addMonths(key, 1)));
      const running = currentPerHome(leases, last).filter((lease) => hasStarted(lease, last));
      return [key, running.reduce((sum, lease) => sum + rentOn(rentTerms(lease), last), 0)];
    }),
  );
}

const cents = (dollars = 0) => Math.round(dollars * 100);

/** What was entered with a property about the costs of a year. Some are a share of its rent. */
function yearlyCosts(
  costs: NonNullable<ReturnType<typeof readPropertyRoiInputs>['input']['expenses']>,
  rentCents: Cents,
): Partial<Record<ExpenseCategoryValue, Cents>> {
  const either = (amount: number | undefined, percent = 0) =>
    amount === undefined ? Math.round((rentCents * percent) / 100) : cents(amount);
  const { hoaMonthly = 0, utilitiesMonthly = 0, leasingCosts = 0, otherExpenses = 0 } = costs;
  return {
    TAXES: cents(costs.propertyTax),
    INSURANCE: cents(costs.insurance),
    REPAIRS: either(costs.maintenance, costs.maintenancePercent),
    MANAGEMENT: either(costs.propertyManagement, costs.propertyManagementPercent),
    UTILITIES: cents(utilitiesMonthly * 12),
    HOA: cents(hoaMonthly * 12),
    COMMISSIONS: cents(leasingCosts),
    OTHER: cents(otherExpenses),
  };
}

/** What is known today about the next months of a property. */
export function aheadOf(
  property: Parameters<typeof readPropertyRoiInputs>[0],
  leases: readonly RunningLease[],
  loans: readonly LoanTerms[],
  month: string,
  comesBack: Pick<Ahead, 'returning' | 'returningIncome'> = {},
): Ahead {
  const rent = rentAhead(leases, month);
  const inAll = Object.values(rent).reduce((sum, cents) => sum + cents, 0);
  const { income = {}, expenses = {} } = readPropertyRoiInputs(property).input;
  return {
    month,
    rent,
    loans: dueByMonth(loans, twelveFrom(month)),
    costs: yearlyCosts(expenses, inAll),
    otherIncome: cents((income.otherMonthlyIncome ?? 0) * 12),
    ...comesBack,
  };
}
