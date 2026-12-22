import { describe, expect, it } from 'vitest';
import { findConflicts, type ConflictItem } from '@/lib/lease-create/conflicts';
import type { IncludeWhen } from '@/lib/lease-create/templates';

const item = (body: string, index = 0, includeWhen: IncludeWhen = 'ALWAYS'): ConflictItem => ({
  id: `c${index}`,
  section: 'CLAUSE',
  title: `Clause ${index}`,
  body,
  includeWhen,
});
const subjects = (...bodies: string[]) =>
  findConflicts(bodies.map((body, index) => item(body, index))).map((conflict) => conflict.subject);

describe('wording that cannot both be true', () => {
  it.each<[string, string, string]>([
    ['Deposit return', 'Landlord will return the deposit within 30 days after the tenancy ends.', 'Landlord must refund the deposit within fourteen (14) days after move-out.'],
    ['Deposit return', 'Landlord will return the rest, with an itemized statement, within 21 days after the tenancy ends.', 'Any deposit balance will be mailed to Tenant no later than 45 days after Tenant vacates.'],
    ['Refund of the pet deposit', 'The refundable pet deposit is $250.', 'The pet deposit of $250 is nonrefundable.'],
    ['Rent', 'Rent is $1,500 per month, due on the 1st.', 'Tenant will pay rent of $1,550 each month.'],
    ['Rent', 'Rent is {{monthly_rent}} per month.', 'The monthly rent is $1,500.'],
    ['Rent due day', 'Rent is due on the 1st day of each month.', 'Rent is due by the fifth of each month.'],
    ['Late fee', 'Tenant will pay one late fee of $75 for that month.', 'A late charge of $50 applies to late rent.'],
    ['Late fee', 'Tenant will pay one late fee of {{late_fee}}.', 'The late fee is 5% of the monthly rent.'],
    ['Late fee', 'Tenant will pay one late fee of {{late_fee}}.', 'No late fee will be charged.'],
    ['Grace period', 'If rent is more than 5 days late, Tenant will pay a late fee.', 'There is a grace period of 3 days.'],
    ['Returned payment fee', 'Tenant will pay $35 for each payment a bank returns unpaid.', 'A returned check costs Tenant $50.'],
    ['Notice before entry', 'Landlord may enter after giving at least 24 hours’ notice.', 'Landlord must give two days’ written notice before entering.'],
    ['Notice before entry', 'Landlord may enter after giving 24 hours’ notice.', 'Landlord may inspect the Premises at any time without notice.'],
    ['Tenant’s notice to end', 'The month-to-month notice period is 30 days for Landlord and 30 days for Tenant.', 'Tenant must give 60 days’ written notice before moving out.'],
    ['Landlord’s notice to end', 'The notice period is 60 days for Landlord and 30 days for Tenant.', 'Landlord may end this tenancy with 30 days’ notice.'],
    ['Renewal notice', 'Either party must give written notice at least 60 days before the end date.', 'Tenant must give 30 days’ notice before the end date if Tenant will not renew.'],
    ['After the end date', 'When the fixed term ends, this lease continues from month to month on the same terms.', 'This lease does not renew on its own.'],
    ['Guest stays', 'A guest may stay up to 14 days in any six-month period.', 'Guests may not stay longer than 7 days.'],
    ['Guest stays', 'Overnight guests may stay three nights per month.', 'A guest may stay up to 14 days in any six-month period.'],
    ['Quiet hours', 'Keep noise down during quiet hours, 10:00 p.m. to 7:00 a.m.', 'Quiet hours are 11 pm – 8 am.'],
    ['Smoke-free distance', 'No one may smoke within 25 feet of a door.', 'Smoking is not allowed within 10 feet of the building.'],
    ['Move-in report', 'Tenant will report anything missing from the checklist within 7 days after moving in.', 'Tenant must return the move-in checklist within 3 days of moving in.'],
    ['Pets', 'Tenant may keep only these pets: one cat. Any other pet needs Landlord’s written consent.', 'No pets are allowed.'],
    ['Pets', 'Pets are allowed.', 'Tenant may not keep a pet without Landlord’s written consent.'],
    ['Smoking', 'No one may smoke or vape inside the Premises.', 'Smoking is allowed on the balcony.'],
    ['Subletting', 'Tenant may not sublet the Premises without Landlord’s written consent.', 'Tenant may sublet the Premises.'],
    ['Changes to the home', 'Tenant may not paint without Landlord’s written consent.', 'Tenant may paint the walls any color.'],
    ['Grills', 'Do not use grills on a balcony.', 'Tenant may use a grill on the balcony.'],
    ['Deposit used as rent', 'Tenant may not use the deposit in place of a rent payment.', 'Tenant may use the deposit as the last month’s rent.'],
    ['Lawn care', 'Tenant will mow and water the lawn.', 'Landlord will mow the lawn weekly.'],
    ['Snow removal', 'Tenant will keep walkways clear of snow.', 'Snow removal is Landlord’s responsibility.'],
    ['Water', 'Tenant will pay for electricity and water.', 'Water is paid by Landlord.'],
    ['Electricity', 'Tenant will pay for electricity.', 'Heat and electricity are included in the rent.'],
    ['Utilities paid by Tenant', 'Tenant will pay for {{tenant_paid_utilities}}.', 'All utilities are included in the rent.'],
    ['Utilities paid by Landlord', 'Landlord will pay for {{landlord_paid_utilities}}.', 'Tenant is responsible for all utilities.'],
    ['Alarm batteries', 'Tenant will replace smoke alarm batteries.', 'Landlord will replace the batteries in every alarm.'],
    ['Repairs', 'Landlord will make repairs within a reasonable time.', 'Tenant is responsible for all repairs.'],
    ['Renters insurance', 'Tenant will carry renters insurance.', 'Renters insurance is recommended but not required.'],
    ['Attorney fees', 'In a lawsuit, the winning party may recover reasonable attorney fees.', 'Tenant will pay Landlord’s attorney fees in any dispute.'],
    ['Shared responsibility', 'Each is responsible for the full rent and every other obligation.', 'Each tenant pays only their share of the rent.'],
    ['Governing law', 'Texas law governs this lease.', 'This lease follows the laws of the State of California.'],
    ['Flood zone', 'The Premises are in a flood hazard area, also called a 100-year flood plain.', 'The Premises are not in a flood hazard area.'],
    ['Rent limits', 'California law limits the amount your rent can be increased.', 'This property is not subject to the rent limits imposed by Section 1947.12 of the Civil Code.'],
    ['Tenant’s notice to end', 'The notice period is 21 days (28 days after six months) for Landlord and 21 days (28 days after six months) for Tenant.', 'Tenant must give six months’ notice before moving out.'],
    ['End date', 'This lease begins on {{start_date}} and ends on {{end_date}}.', 'The lease term ends on May 31, 2027.'],
    ['Early move-out fee', 'Tenant may end this lease early by paying two months’ rent.', 'The early termination fee is one month’s rent.'],
    ['Payment method', 'Tenant will pay rent online or by check.', 'Rent must be paid with certified funds.'],
    ['Running a business', 'Tenant may not run a business that brings customers.', 'Tenant may run a business from the Premises.'],
    ['Landlord’s notice to end', 'Landlord’s notice period is 60 days and Tenant’s is 30 days, or longer if the law requires.', 'Landlord may end this tenancy with 30 days’ notice.'],
    ['Tenant’s notice to end', 'Landlord’s notice period is then 30 days and Tenant’s is 30 days, or longer if the law requires.', 'Tenant must give 60 days’ written notice before moving out.'],
    ['Tenant’s notice to end', 'Landlord’s notice period is 30 days (60 days once Tenant has lived in the Premises a year) and Tenant’s is 30 days.', 'Tenant must give 60 days’ written notice before moving out.'],
    ['First rent payment', 'The first rent payment is due on {{first_rent_date}}.', 'The first payment is due on March 1, 2027.'],
    ['Refund of the move-in fee', 'The move-in fee is nonrefundable once Tenant moves in.', 'The move-in fee is refundable.'],
    ['Deposit due', 'The security deposit is $1,500, due by the start date unless Landlord already holds it.', 'Tenant will pay the security deposit when signing this lease.'],
    ['Forwarding address', 'Tenant will give Landlord a forwarding address in writing within 4 days after moving out.', 'Tenant must provide a forwarding address no later than 10 days after move-out.'],
    ['Assistance animals', 'An assistance animal is not a pet.', 'No pets, including service animals, may live in the Premises.'],
  ])('%s: %s / %s', (subject, a, b) => {
    expect(subjects(a, b)).toContain(subject);
    expect(subjects(b, a)).toContain(subject);
  });
});

describe('wording that goes together', () => {
  it.each<[string, string]>([
    ['Landlord will return the deposit within 30 days after the tenancy ends.', 'The deposit will be refunded within one month after move-out.'],
    ['Landlord will return the deposit within 30 days after the tenancy ends.', 'Landlord will tell Tenant within 14 days after receiving the deposit which bank holds it.'],
    ['Landlord will return the deposit within the time the law requires after the tenancy ends.', 'Landlord will return the deposit within 14 days.'],
    ['Rent is $1,500 per month.', 'Tenant will pay pet rent of $35 each month with the rent.'],
    ['Rent is $1,500 per month.', 'Rent for March 15, 2027 through March 31, 2027 is $822.58 instead of a full month’s rent.'],
    ['Rent is {{monthly_rent}} per month.', 'Parking is $50 per month.'],
    ['Tenant will pay one late fee of $75 for that month.', 'A late fee may not exceed 10% of the rent.'],
    ['Tenant will pay one late fee of $75 for that month.', 'Tenant will pay $35 for each returned check.'],
    ['Landlord may enter after giving 24 hours’ notice.', 'Landlord may enter without notice in an emergency.'],
    ['Landlord may enter after giving 24 hours’ notice.', 'Tenant must give 30 days’ notice before moving out.'],
    ['Landlord may enter after giving two days’ notice.', 'Landlord will give 48 hours’ notice before entry.'],
    ['Either party must give written notice at least 60 days before the end date.', 'The month-to-month notice period is 30 days for Landlord and 30 days for Tenant.'],
    ['Tenant may end this lease before the end date by giving at least 60 days’ written notice and paying two months’ rent.', 'Once it is month to month, either party may end it with 30 days’ notice.'],
    ['Tenant may end this lease before the end date by giving at least 60 days’ written notice and paying two months’ rent.', 'A tenant called to military service may end this lease with 30 days’ notice.'],
    ['A guest may stay up to 14 days in any six-month period.', 'Guests may stay 14 nights every 6 months.'],
    ['Quiet hours are 10 pm – 7 am.', 'Keep noise down during quiet hours, 10:00 p.m. to 7:00 a.m.'],
    ['Quiet hours are 10 pm – 7 am.', 'The pool is open from 9 a.m. to 9 p.m.'],
    ['No one may smoke or vape inside the Premises.', 'Do not disable smoke alarms.'],
    ['Tenant may not keep a pet without Landlord’s written consent.', 'No pets are allowed.'],
    ['Tenant may not keep a pet without Landlord’s written consent.', 'An assistance animal is not a pet, and Landlord will not charge a pet deposit for one.'],
    ['Tenant may keep only these pets: one cat. Any other pet needs Landlord’s written consent.', 'Tenant may not keep any other animal without Landlord’s written consent.'],
    ['Tenant may not keep a pet without Landlord’s written consent.', 'Tenant will pay for damage caused by Tenant, guests or their animals.'],
    ['Tenant will pay for electricity and gas, and Landlord will pay for water and trash.', 'Water is included in the rent.'],
    ['Tenant will pay for {{tenant_paid_utilities}}.', 'Landlord will pay for {{landlord_paid_utilities}}.'],
    ['Landlord will make repairs within a reasonable time.', 'Tenant will promptly report anything that needs repair.'],
    ['Landlord will make repairs within a reasonable time.', 'Tenant will pay the cost of repairs for damage Tenant caused.'],
    ['Tenant will mow the lawn.', 'Landlord will handle trees, irrigation repairs and major landscaping.'],
    ['Tenant may not paint without Landlord’s written consent.', 'Lead from paint, paint chips, and dust can pose health hazards.'],
    ['The security deposit is $1,500.', 'The refundable pet deposit is $250.'],
    ['Tenant will report anything missing from the checklist within 7 days after moving in.', 'Landlord will return the deposit within 30 days after the tenancy ends.'],
    ['Tenant will pay rent online or by check.', 'After two returned payments in 12 months, Landlord may require certified funds instead of other payment methods.'],
    ['Tenant will pay for damage beyond normal wear and tear.', 'Small nail holes for pictures are allowed.'],
    ['Texas law governs this lease.', 'Tenant acknowledges receiving the notices Texas law requires.'],
    ['This lease begins on March 1, 2027 and ends on February 29, 2028.', 'The lease term ends on 2/29/2028.'],
    ['Do not post signs.', 'Tenant may post signs the law protects.'],
    ['If rent is more than 5 days late, Tenant will pay a late fee of $50.', 'State law allows a late fee of up to 4% of one month’s rent.'],
    ['The notice period is one month for Landlord and one month for Tenant.', 'Landlord will give Tenant the deposit notice state law requires. Tenant will give Landlord a forwarding address in writing within 4 days after moving out.'],
    ['The notice period is 30 days (60 days after a year) for Landlord and 30 days for Tenant.', 'After all of the tenants have lawfully occupied the property for 12 months or more, a landlord must provide a statement of cause in any notice to terminate a tenancy.'],
    ['Landlord’s notice period is 30 days (60 days once Tenant has lived in the Premises a year) and Tenant’s is 30 days, or longer if the law requires.', 'Landlord may end a month-to-month tenancy with 60 days’ notice.'],
    ['Landlord’s notice period is 21 days (28 days once the tenancy has lasted six months, 91 days once it has lasted a year) and Tenant’s is 21 days.', 'Tenant must give 21 days’ notice before moving out.'],
    ['Landlord’s notice period is then the time the law requires and Tenant’s is 30 days, or longer if the law requires.', 'Tenant must give 30 days’ notice before moving out.'],
    ['Tenant will give Landlord a forwarding address in writing.', 'Tenant will give Landlord a forwarding address in writing within 4 days after moving out.'],
    ['The security deposit is $1,500, due by the start date unless Landlord already holds it.', 'Before Tenant pays a deposit, Landlord will give Tenant a list of existing damage.'],
    ['The security deposit is $1,500, due by the start date.', 'Landlord and Tenant will sign the energy disclosure before Tenant signs this lease or pays a deposit.'],
    ['The first rent payment is due on {{first_rent_date}}.', 'The security deposit is $1,500, due by the start date.'],
    ['The Premises are in a flood hazard area.', 'The county has information about flood risk, including whether the Premises may be in a flood hazard area.'],
  ])('%s / %s', (a, b) => {
    expect(subjects(a, b)).toEqual([]);
    expect(subjects(b, a)).toEqual([]);
  });
});

describe('one clause that says two things', () => {
  const lease = [{ subject: 'Late fee', says: '$75.00', charged: true }];
  const values = { late_fee: '$75.00', monthly_rent: '$1,650.00' };
  const fee = (body: string) => findConflicts([item(body)], { values, settings: lease, together: true });

  it('finds an amount beside the lease’s own', () => {
    const [conflict, ...rest] = fee(
      'If rent is late, Tenant will pay one late fee of {{late_fee}}. The late fee is $90.00.',
    );
    expect(rest).toEqual([]);
    expect(conflict).toMatchObject({
      subject: 'Late fee',
      typed: ['c0'],
      sides: [
        { itemId: 'c0', says: '$75.00 and $90.00' },
        { itemId: null, says: '$75.00' },
      ],
    });
  });

  it.each([
    ['the value typed out as well', 'The late fee is {{late_fee}}. Tenant will pay a late fee of $75.'],
    ['a limit', 'The late fee is {{late_fee}}. The late fee will never be more than 5% of the rent.'],
    ['another amount in the sentence', 'Tenant will pay a late fee of {{late_fee}} when rent of {{monthly_rent}} is late.'],
  ])('leaves %s alone', (_, body) => {
    expect(fee(body)).toEqual([]);
  });

  it.each<[string, string]>([
    ['Guest stays', 'A guest may stay up to 14 days in any six-month period. Guests may stay for 7 days.'],
    ['Deposit return', 'Landlord will return the deposit within 30 days after the tenancy ends. Landlord will refund the deposit within 14 days.'],
    ['Quiet hours', 'Quiet hours are 10 pm – 7 am. Quiet hours are 11 pm – 8 am.'],
    ['Notice before entry', 'Landlord may enter after 24 hours’ notice. Landlord will give two days’ notice before entering.'],
  ])('finds two answers about %s', (subject, body) => {
    const found = findConflicts([item(body)]);
    expect(found.map((conflict) => conflict.subject)).toEqual([subject]);
    expect(found[0].sides).toHaveLength(1);
  });

  it.each([
    'Quiet hours are 10 pm – 7 am. On weekends, quiet hours are 11 pm – 9 am.',
    'Landlord will return the deposit within 15 days after the tenancy ends. If Landlord keeps any of the deposit, Landlord will send the list within 30 days.',
    'No one may smoke inside the Premises. Smoking is allowed on the balcony.',
    'Landlord may enter after 24 hours’ notice. In an emergency, Landlord may enter without notice.',
  ])('leaves a special case alone: %s', (body) => {
    expect(findConflicts([item(body)])).toEqual([]);
  });
});
