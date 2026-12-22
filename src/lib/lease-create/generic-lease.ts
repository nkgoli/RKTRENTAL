import type {
  IncludeWhen,
  TemplateContent,
  TemplateFees,
  TemplateItem,
  TemplateSection,
} from './templates';

type Draft = Omit<TemplateItem, 'order'>;
const entry = (section: TemplateSection) =>
  (id: string, title: string, body: string, includeWhen: IncludeWhen = 'ALWAYS', required = false): Draft =>
    ({ id, section, title, body, includeWhen, required });
const clause = entry('CLAUSE');
const rule = entry('RULE');
const disclosure = entry('DISCLOSURE');

/**
 * 40 C.F.R. § 745.113(b)(1) prescribes this statement word for word for homes built before 1978,
 * so it keeps the regulation's "lessors" and "lessees".
 */
export const LEAD_WARNING_STATEMENT =
  'Housing built before 1978 may contain lead-based paint. Lead from paint, paint chips, and dust can pose health hazards if not managed properly. Lead exposure is especially harmful to young children and pregnant women. Before renting pre-1978 housing, lessors must disclose the presence of lead-based paint and/or lead-based paint hazards in the dwelling. Lessees must also receive a federally approved pamphlet on lead poisoning prevention.';

/**
 * Two rules keep these from contradicting each other. Each duty, amount and deadline is stated in
 * one clause only, and a clause that makes an exception says so. Clauses that cannot both be true
 * have conditions that never hold together (see NEVER_TOGETHER).
 */
const items: Draft[] = [
  clause('parties', 'Parties and premises', 'This lease is between {{landlord_name}} (“Landlord”) and {{tenant_names}} (“Tenant”) for the home at {{property_address}} (the “Premises”). Tenant will use the Premises as a private residence.', 'ALWAYS', true),
  clause('term', 'Term', 'This lease has a fixed term that begins on {{start_date}} and ends on {{end_date}}.', 'FIXED_TERM', true),
  clause('month-to-month', 'Month-to-month term', 'This lease begins on {{start_date}} and continues from month to month. Either party may end it with written notice, for any reason the law allows. The notice period is {{landlord_notice_period}} for Landlord and {{tenant_notice_period}} for Tenant, or longer if the law requires.', 'MONTH_TO_MONTH', true),
  clause('auto-renew', 'Month to month after the term', 'When the fixed term ends, this lease continues from month to month on the same terms. To stop that, Landlord or Tenant must give written notice at least {{nonrenewal_notice_days}} days before the end date, or earlier if the law requires. Once it is month to month, either party may end it with written notice, for any reason the law allows. The notice period is then {{landlord_notice_period}} for Landlord and {{tenant_notice_period}} for Tenant, or longer if the law requires.', 'AUTO_RENEW'),
  clause('no-auto-renew', 'No automatic renewal', 'This lease does not renew on its own. Tenant will move out by the end date unless both parties sign a renewal or the law gives Tenant the right to stay.', 'NO_AUTO_RENEW'),
  clause('rent', 'Rent', 'Rent is {{monthly_rent}} per month, due in advance on the {{rent_due_day}} day of each month. Tenant will pay online, by check or by another method Landlord accepts.', 'ALWAYS', true),
  clause('first-month', 'First month', 'Rent for {{first_period}} is {{prorated_rent}} instead of a full month’s rent, due on the start date.', 'PRORATED'),
  clause('rent-start', 'First rent payment', 'No rent is due for {{first_period}}. The first payment is due on {{first_rent_date}}.', 'RENT_STARTS_LATER'),
  clause('late-fee', 'Late fee', 'If Landlord has not received the full rent within {{grace_period_days}} days after it is due, Tenant will pay one late fee of {{late_fee}} for that month.', 'LATE_FEE'),
  clause('returned-payments', 'Returned payments', 'Tenant will pay {{returned_payment_fee}} for each payment a bank returns unpaid. After two returned payments in 12 months, Landlord may require certified funds instead of other payment methods.', 'RETURNED_FEE'),
  clause('deposit', 'Security deposit', 'The security deposit is {{security_deposit}}, due before Tenant moves in unless Landlord already holds it. After the tenancy ends, Landlord may deduct unpaid rent, the cost of repairing damage beyond normal wear and tear, the cost of cleaning the Premises to their move-in condition, and other charges the law allows. Landlord will return the rest, with an itemized statement, within {{deposit_return_period}} after the tenancy ends and Tenant returns the Premises. Tenant may not use the deposit in place of a rent payment.', 'SECURITY_DEPOSIT', true),
  clause('move-in-fee', 'Move-in fee', 'Tenant will pay a one-time move-in fee of {{move_in_fee}} by the start date. This fee is not a deposit.', 'MOVE_IN_FEE'),
  clause('utilities-tenant', 'Utilities paid by Tenant', 'Tenant will pay for {{tenant_paid_utilities}} and keep them connected until the tenancy ends.', 'TENANT_UTILITIES'),
  clause('utilities-landlord', 'Utilities paid by Landlord', 'Landlord will pay for {{landlord_paid_utilities}}.', 'LANDLORD_UTILITIES'),
  clause('occupants', 'Occupants', 'Occupants other than Tenant: {{occupants}}. No one else may live in the Premises without Landlord’s written consent, except a child who joins Tenant’s family or anyone the law allows.'),
  clause('guests', 'Guests', 'A guest may stay up to {{guest_max_days}} days in any six-month period. A longer stay needs Landlord’s written consent.'),
  clause('subletting', 'Subletting', 'Tenant may not sublet the Premises, assign this lease, or offer the Premises as a short-term rental without Landlord’s written consent.'),
  clause('move-in-condition', 'Move-in condition', 'Landlord and Tenant will record the condition of the Premises on a move-in checklist. Tenant will report anything missing from it in writing within {{move_in_report_days}} days after moving in.'),
  clause('delayed-move-in', 'Delayed move-in', 'If the Premises are not ready on the start date, Tenant owes no rent until they are. If the delay lasts more than {{possession_grace_days}} days, Tenant may cancel this lease in writing and get back everything paid.'),
  clause('tenant-care', 'Tenant’s care of the premises', 'Tenant will keep the Premises clean and safe, replace light bulbs and air filters, and promptly report leaks, mold, pests and anything else that needs repair. Tenant will pay for damage beyond normal wear and tear caused by Tenant, occupants, guests or their animals.'),
  clause('landlord-repairs', 'Landlord’s repairs', 'Landlord will keep the Premises fit to live in, including the structure, roof, plumbing, heating, electrical systems and any appliances Landlord provides. Landlord will make repairs within a reasonable time after Tenant reports a problem, or sooner if the law requires.'),
  clause('emergencies', 'Emergencies', 'For fire, a gas leak or immediate danger, leave and call 911. For flooding, loss of heat or another urgent problem, call {{landlord_phone}}.', 'LANDLORD_PHONE'),
  clause('appliances', 'Appliances', 'Landlord provides these appliances: {{appliances}}. They stay in the Premises when Tenant moves out.', 'APPLIANCES'),
  clause('entry', 'Landlord’s entry', 'Landlord may enter at reasonable times to inspect, make repairs or show the Premises after giving {{entry_notice}}. Landlord may enter without notice in an emergency or when the law allows.'),
  clause('alterations', 'Changes to the premises', 'Tenant may not paint, install fixtures, change locks or make other alterations without Landlord’s written consent. Tenant will undo approved changes before moving out unless Landlord agrees to keep them. Small nail holes for pictures are allowed and count as normal wear and tear.'),
  clause('keys', 'Keys', 'Tenant will pay {{key_fee}} for each key or access device that is lost or not returned.', 'KEY_FEE'),
  clause('pets', 'Pets', 'Tenant may keep only these pets: {{approved_pets}}. Tenant will control them, clean up after them and keep their licenses and vaccinations current. Any other pet needs Landlord’s written consent.', 'PETS_ALLOWED'),
  clause('pet-deposit', 'Pet deposit', 'The refundable pet deposit is {{pet_deposit}}, due before Tenant moves in unless Landlord already holds it. Landlord will return it, less the cost of repairing damage the pets caused, within {{deposit_return_period}} after the tenancy ends and Tenant returns the Premises.', 'PET_DEPOSIT'),
  clause('no-pets', 'No pets', 'Tenant may not keep or host a pet without Landlord’s written consent.', 'NO_PETS'),
  clause('assistance-animals', 'Assistance animals', 'An assistance animal is not a pet. Landlord will make the reasonable accommodations fair housing law requires and will not charge a pet deposit, fee or rent for one.'),
  clause('parking', 'Parking', 'Tenant may park only in these spaces: {{parking_spaces}}. Vehicles must run and have current registration. Vehicles parked elsewhere on the property may be towed as the law allows.', 'ASSIGNED_PARKING'),
  clause('yard', 'Yard care', 'Tenant will mow and water the lawn and keep walkways and driveways clear of snow, ice and debris. Landlord will handle trees, irrigation repairs and major landscaping.', 'SINGLE_FAMILY'),
  clause('smoke-free', 'Smoke-free premises', 'No one may smoke or vape inside the Premises, in shared areas, or within {{smoke_free_distance}} feet of a door or window.'),
  clause('conduct', 'Conduct', 'Tenant, occupants and guests will not disturb neighbors, damage the property, create a danger, or use the Premises for anything illegal.'),
  clause('insurance', 'Renters insurance', 'Tenant will carry renters insurance with at least {{liability_coverage}} of liability coverage and give Landlord proof by the start date. Landlord’s insurance does not cover Tenant’s belongings.'),
  clause('belongings', 'Loss and damage', 'Landlord is not responsible for loss of or damage to Tenant’s belongings unless Landlord’s negligence or failure to meet a legal duty caused it.'),
  clause('casualty', 'Fire and other disasters', 'If fire or another disaster makes the Premises unfit to live in, Tenant owes no rent until they are repaired. If they cannot be repaired within a reasonable time, either party may end this lease in writing.'),
  clause('early-move-out', 'Moving out early', 'Tenant may end this lease before the end date only as this lease or the law allows, such as for military service or domestic violence. If Tenant moves out early for any other reason, Tenant owes rent until the end date or until a new tenant begins paying rent, whichever comes first. Landlord will make reasonable efforts to find a new tenant.', 'FIXED_TERM'),
  clause('breach', 'Breaking this lease', 'If Tenant does not pay rent or breaks another term, Landlord may give the notice the law requires and, if the problem is not fixed in time, end the tenancy and seek what is owed. If Landlord breaks this lease, Tenant may use any remedy the law allows.'),
  clause('move-out', 'Moving out', 'When the tenancy ends, Tenant will remove all belongings, return all keys, leave the Premises clean and in the same condition as at move-in except for normal wear and tear, and give Landlord a forwarding address. Belongings left behind will be handled as the law requires.'),
  clause('holdover', 'Staying past the end', 'If Tenant stays after the tenancy ends without Landlord’s consent, Tenant owes rent for each day at the daily rate, plus any damages the law allows.'),
  clause('joint', 'Shared responsibility', 'If more than one person signs as Tenant, each is responsible for the full rent and every other obligation of this lease.', 'ALWAYS', true),
  clause('notices', 'Notices', 'Notices must be in writing, except in an emergency. Notices to Landlord go to {{landlord_address}}. Notices to Tenant go to the Premises, or by email where the law allows.', 'ALWAYS', true),
  clause('attorney-fees', 'Attorney fees', 'In a lawsuit over this lease, the winning party may recover reasonable attorney fees and court costs if the law allows.'),
  clause('entire-agreement', 'Entire agreement', 'This lease, with its house rules, disclosures and signed addenda, is the whole agreement. If they conflict, a signed addendum controls over this lease, and this lease controls over the house rules. Any change must be in writing and signed by Landlord and Tenant, except a change this lease lets Landlord make by written notice. If a court finds part of it invalid, the rest stays in effect.', 'ALWAYS', true),
  clause('governing-law', 'Governing law', 'The law where the Premises are located governs this lease. If any term conflicts with a law that cannot be waived, that law controls.', 'ALWAYS', true),

  rule('quiet-hours', 'Quiet hours', 'Keep noise down during quiet hours, {{quiet_hours}}.', 'MULTI_UNIT'),
  rule('shared-areas', 'Shared areas', 'Keep hallways, stairs and other shared areas clear, and follow any posted hours.', 'MULTI_UNIT'),
  rule('trash-shared', 'Shared trash and recycling', 'Bag trash, use the marked bins and close the lids. Ask Landlord before leaving large items.', 'MULTI_UNIT'),
  rule('trash-curbside', 'Curbside trash and recycling', 'Put bins out no earlier than the evening before pickup and bring them in the same day.', 'SINGLE_FAMILY'),
  rule('moves', 'Moves and deliveries', 'Arrange move-ins, move-outs and large deliveries with Landlord in advance.', 'MULTI_UNIT'),
  rule('grills', 'Grills and open flames', 'Do not use grills, fire pits or open flames on a balcony or within {{grill_distance}} feet of a building.'),
  rule('drains', 'Drains', 'Do not put grease, wipes or diapers down drains or toilets.'),
  rule('safety', 'Safety', 'Do not disable smoke or carbon monoxide alarms, overload outlets, or store fuel or other hazardous materials indoors.'),
  rule('balcony', 'Balconies and patios', 'Keep only outdoor furniture and plants on the balcony or patio, and hang nothing over the railing.', 'BALCONY_PATIO'),
  rule('laundry', 'Shared laundry', 'Use the laundry room during posted hours, clean the lint filter and remove clothes promptly.', 'SHARED_LAUNDRY'),
  rule('pet-areas', 'Pets outdoors', 'Keep pets leashed outside the Premises.', 'PETS_ALLOWED'),
  rule('rule-changes', 'Changes to these rules', 'Landlord may make reasonable changes to these rules by written notice.'),

  disclosure('lead-paint', 'Lead-based paint', `The Premises were built before 1978. Lead Warning Statement: ${LEAD_WARNING_STATEMENT} Before Tenant signs this lease, Landlord and Tenant will complete the federal lead disclosure form and Landlord will give Tenant the pamphlet “Protect Your Family From Lead in Your Home.”`, 'PRE_1978', true),
  disclosure('owner-agent', 'Owner and manager', '{{landlord_name}}, at {{landlord_address}}, is the owner or an agent authorized to manage the Premises and accept notices and legal papers.'),
  disclosure('alarms', 'Smoke and carbon monoxide alarms', 'The Premises have working smoke alarms, and carbon monoxide alarms where the law requires them. Tenant will test them monthly, replace their batteries and report any that do not work.'),
  disclosure('flood-zone', 'Flood zone', 'The Premises are in a flood hazard area, also called a 100-year flood plain. Landlord’s insurance does not cover Tenant’s belongings, and most renters insurance does not cover flood damage.', 'FLOOD_ZONE'),
];

/** A complete general lease in plain English. Anything set by state law defers to the law. */
export const GENERIC_ITEMS: TemplateItem[] = items.map((item, order) => ({ ...item, order }));

export const GENERIC_VALUES: Record<string, string> = {
  deposit_return_period: 'the time the law requires',
  entry_notice: 'the notice the law requires',
  landlord_notice_period: '30 days',
  tenant_notice_period: '30 days',
  move_in_report_days: '7',
  possession_grace_days: '14',
  guest_max_days: '14',
  liability_coverage: '$100,000',
  smoke_free_distance: '25',
  grill_distance: '10',
  quiet_hours: '10:00 p.m. to 7:00 a.m.',
};

export const GENERIC_FEES: TemplateFees = {
  lateFee: '75',
  graceDays: 5,
  moveInFee: '',
  petDeposit: '',
  returnedPaymentFee: '35',
  keyFee: '',
};

export const genericContent = (name: string): TemplateContent => ({
  name,
  state: null,
  items: GENERIC_ITEMS.map((item) => ({ ...item })),
  defaultFees: { ...GENERIC_FEES },
  values: { ...GENERIC_VALUES },
  labels: {},
  ignored: [],
});

/** Offered when a manager adds a clause; none of these is in a lease until it is picked. */
export const CLAUSE_LIBRARY: Draft[] = [
  clause('early-move-out-fee', 'Early move-out fee', 'Tenant may end this lease before the end date by giving at least {{early_termination_notice_days}} days’ written notice and paying {{early_termination_fee}}. Tenant pays rent through the move-out date and owes none after it.', 'FIXED_TERM'),
  clause('pet-rent', 'Pet rent', 'Tenant will pay pet rent of {{pet_rent}} each month with the rent.', 'PETS_ALLOWED'),
  clause('rent-changes', 'Rent changes', 'Once any fixed term has ended, Landlord may change the rent by written notice given as far ahead as the law requires.'),
  clause('home-business', 'Working from home', 'Tenant may work from home but may not run a business that brings customers, employees or regular deliveries to the Premises.'),
  clause('furnishings', 'Furnishings', 'Landlord provides the furnishings on the attached inventory. Tenant will leave them in the Premises in the same condition, except for normal wear and tear.'),
  clause('storage', 'Storage', 'Tenant may use this storage space: {{storage_space}}. Tenant will not keep fuel, food or anything illegal there.'),
  clause('amenities', 'Pool and amenities', 'Tenant and guests will follow the posted rules for the pool, gym and other amenities.'),
  clause('association', 'Community association', 'The Premises are in a community association. Landlord will give Tenant its rules, and Tenant will follow them. Where they differ from this lease, the stricter rule applies.'),
  clause('sale', 'Sale of the property', 'If Landlord sells the property, this lease continues with the new owner.'),
  rule('heavy-items', 'Heavy items', 'Get Landlord’s written consent before bringing in a waterbed, a large aquarium or another unusually heavy item.'),
  rule('signs', 'Signs', 'Do not post signs that can be seen from outside, except those the law protects.'),
  rule('window-coverings', 'Window coverings', 'Use only blinds, curtains or shades in windows.'),
  rule('bicycles', 'Bicycles', 'Keep bicycles and scooters inside the Premises or in marked storage, not in hallways or on stairs.'),
  disclosure('known-conditions', 'Known conditions', 'Landlord knows of these conditions in the Premises, such as mold, bed bugs or past flooding: {{known_conditions}}.'),
];
