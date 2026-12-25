import { rule, type StateLaw } from './state-rules';
import type { StateCode } from './us-states';

/**
 * What each state sets for a lease: its deadlines, its limits and the notices it has to carry. A
 * rule that could not be traced to the law itself is left out, so the lease keeps wording that
 * defers to the law. Notices the law prescribes word for word keep those words.
 */
export const STATE_LAW: Record<StateCode, StateLaw> = {
  AL: {
    rules: {
      deposit_return_period: rule(
        '60 days',
        'Ala. Code § 35-9A-201(b)-(c), (f)',
        'https://law.justia.com/codes/alabama/2022/title-35/chapter-9a/article-2/section-35-9a-201/',
      ),
      entry_notice: rule(
        'at least 2 days’ notice',
        'Ala. Code § 35-9A-303(c)',
        'https://codes.findlaw.com/al/title-35-property/al-code-sect-35-9a-303/',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Ala. Code § 35-9A-441(b)',
        'https://law.justia.com/codes/alabama/2009/Title35/Chapter9A/35-9A-441.html',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Ala. Code § 35-9A-441(b)',
        'https://law.justia.com/codes/alabama/2009/Title35/Chapter9A/35-9A-441.html',
      ),
    },
    depositMonths: {
      months: 1,
      cite: 'Ala. Code § 35-9A-201(a)',
      url: 'https://law.justia.com/codes/alabama/2022/title-35/chapter-9a/article-2/section-35-9a-201/',
    },
  },
  AK: {
    rules: {
      deposit_return_period: rule(
        '14 days (30 days if Landlord makes deductions)',
        'Alaska Stat. § 34.03.070(g)',
        'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=34.03.070&secEnd=34.03.070',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'Alaska Stat. § 34.03.140',
        'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=34.03.010&secEnd=34.03.380',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Alaska Stat. § 34.03.290(b)',
        'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=34.03.290&secEnd=34.03.300',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Alaska Stat. § 34.03.290(b)',
        'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=34.03.290&secEnd=34.03.300',
      ),
    },
    depositMonths: {
      months: 2,
      rentUpTo: 2000,
      cite: 'Alaska Stat. § 34.03.070(a), (h)',
      url: 'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=34.03.070&secEnd=34.03.070',
    },
  },
  AZ: {
    rules: {
      deposit_return_period: rule(
        '14 business days',
        'Ariz. Rev. Stat. § 33-1321(D)',
        'https://www.azleg.gov/ars/33/01321.htm',
      ),
      entry_notice: rule(
        'at least 2 days’ notice',
        'Ariz. Rev. Stat. § 33-1343(D)',
        'https://www.azleg.gov/ars/33/01343.htm',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Ariz. Rev. Stat. § 33-1375(B)',
        'https://www.azleg.gov/ars/33/01375.htm',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Ariz. Rev. Stat. § 33-1375(B)',
        'https://www.azleg.gov/ars/33/01375.htm',
      ),
    },
    depositMonths: {
      months: 1.5,
      cite: 'Ariz. Rev. Stat. § 33-1321(A)',
      url: 'https://www.azleg.gov/ars/33/01321.htm',
    },
    disclosures: [
      {
        id: 'act',
        title: 'Landlord-tenant act',
        body: 'The Arizona Residential Landlord and Tenant Act is available on the Arizona Department of Housing’s website.',
        cite: 'Ariz. Rev. Stat. § 33-1322(B)',
        url: 'https://www.azleg.gov/ars/33/01322.htm',
      },
      {
        id: 'fee-purpose',
        title: 'Nonrefundable fee',
        body: 'The move-in fee is nonrefundable once Tenant moves in. It pays for {{move_in_fee_purpose}}.',
        includeWhen: 'MOVE_IN_FEE',
        cite: 'Ariz. Rev. Stat. § 33-1321(B)',
        url: 'https://www.azleg.gov/ars/33/01321.htm',
      },
      {
        id: 'move-in-papers',
        title: 'Move-in papers',
        body: 'When Tenant moves in, Landlord will give Tenant a signed copy of this lease and the move-in checklist. Tenant may attend any move-out inspection.',
        cite: 'Ariz. Rev. Stat. § 33-1321(C)',
        url: 'https://www.azleg.gov/ars/33/01321.htm',
      },
      {
        id: 'bed-bugs',
        title: 'Bed bugs',
        body: 'Landlord will give Tenant educational materials about bed bugs.',
        includeWhen: 'MULTI_UNIT',
        cite: 'Ariz. Rev. Stat. § 33-1319',
        url: 'https://www.azleg.gov/ars/33/01319.htm',
      },
      {
        id: 'pool',
        title: 'Pool safety',
        body: 'If the Premises have a swimming pool, Landlord will give Tenant the state’s pool safety notice before Tenant moves in.',
        cite: 'Ariz. Rev. Stat. § 36-1681',
        url: 'https://azleg.gov/ars/36/01681.htm',
      },
    ],
  },
  AR: {
    rules: {
      deposit_return_period: rule(
        '60 days',
        'Ark. Code Ann. § 18-16-305(a)',
        'https://codes.findlaw.com/ar/title-18-property/ar-code-sect-18-16-305/',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        '30 days',
        'Ark. Code Ann. § 18-17-704(b)',
        'https://law.justia.com/codes/arkansas/title-18/subtitle-2/chapter-17/subchapter-7/section-18-17-704/',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Ark. Code Ann. § 18-17-704(b)',
        'https://law.justia.com/codes/arkansas/title-18/subtitle-2/chapter-17/subchapter-7/section-18-17-704/',
      ),
    },
    depositMonths: {
      months: 2,
      note: 'for owners of six or more units',
      cite: 'Ark. Code Ann. § 18-16-304',
      url: 'https://law.justia.com/codes/arkansas/title-18/subtitle-2/chapter-16/subchapter-3/section-18-16-304/',
    },
  },
  CA: {
    rules: {
      deposit_return_period: rule(
        '21 days',
        'Cal. Civ. Code § 1950.5(h)',
        'https://california.public.law/codes/civil_code_section_1950.5',
      ),
      entry_notice: rule(
        'at least 24 hours’ written notice',
        'Cal. Civ. Code § 1954',
        'https://california.public.law/codes/civil_code_section_1954',
      ),
      landlord_notice_period: rule(
        '30 days (60 days once Tenant has lived in the Premises a year)',
        'Cal. Civ. Code § 1946.1',
        'https://law.justia.com/codes/california/code-civ/division-3/part-4/title-5/chapter-2/section-1946-1/',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Cal. Civ. Code § 1946.1',
        'https://law.justia.com/codes/california/code-civ/division-3/part-4/title-5/chapter-2/section-1946-1/',
      ),
    },
    depositMonths: {
      months: 1,
      note: 'two months for some small landlords',
      cite: 'Cal. Civ. Code § 1950.5(c)',
      url: 'https://california.public.law/codes/civil_code_section_1950.5',
    },
    disclosures: [
      {
        id: 'rent-contact',
        title: 'Rent and contact details',
        body: 'Rent may be paid to {{landlord_name}} at {{landlord_address}}. The phone number is {{landlord_phone}}.',
        cite: 'Cal. Civ. Code § 1962(a)',
        url: 'https://law.justia.com/codes/california/code-civ/division-3/part-4/title-5/chapter-4/section-1962/',
      },
      {
        id: 'rent-limits',
        title: 'Rent limits and just cause',
        body: 'California law limits the amount your rent can be increased. See Section 1947.12 of the Civil Code for more information. California law also provides that after all of the tenants have continuously and lawfully occupied the property for 12 months or more or at least one of the tenants has continuously and lawfully occupied the property for 24 months or more, a landlord must provide a statement of cause in any notice to terminate a tenancy. See Section 1946.2 of the Civil Code for more information.',
        replaces: 'exempt',
        cite: 'Cal. Civ. Code § 1946.2(f)',
        url: 'https://california.public.law/codes/civil_code_section_1946.2',
      },
      {
        id: 'offender-database',
        title: 'Sex offender database',
        body: 'Notice: Pursuant to Section 290.46 of the Penal Code, information about specified registered sex offenders is made available to the public via an Internet Web site maintained by the Department of Justice at www.meganslaw.ca.gov. Depending on an offender’s criminal history, this information will include either the address at which the offender resides or the community of residence and ZIP Code in which he or she resides.',
        cite: 'Cal. Civ. Code § 2079.10a(a)',
        url: 'https://codes.findlaw.com/ca/civil-code/civ-sect-2079-10a/',
      },
      {
        id: 'bed-bugs',
        title: 'Bed bugs',
        body: 'Landlord will give Tenant the state’s bed bug notice before Tenant signs. Tenant will tell Landlord in writing right away about a suspected infestation.',
        cite: 'Cal. Civ. Code § 1954.603',
        url: 'https://law.justia.com/codes/california/code-civ/division-3/part-4/title-5/chapter-2-8/section-1954-603/',
      },
      {
        id: 'mold',
        title: 'Mold',
        body: 'Landlord will give Tenant the California Department of Public Health booklet on dampness and mold before Tenant signs.',
        cite: 'Cal. Health & Safety Code § 26148',
        url: 'https://www.cdph.ca.gov/Programs/CCDPHP/DEODC/EHLB/IAQ/CDPH%20Document%20Library/CDPH_Mold_Booklet_2021-May12.pdf',
      },
      {
        id: 'flood',
        title: 'Flood hazard information',
        body: 'Tenant can look up hazards for the Premises on the website of the California Governor’s Office of Emergency Services. Landlord recommends flood insurance for Tenant’s belongings.',
        includeWhen: 'FLOOD_ZONE',
        cite: "Cal. Gov't Code § 8589.45(a)",
        url: 'https://codes.findlaw.com/ca/government-code/gov-sect-8589-45/',
      },
    ],
    optional: [
      {
        id: 'exempt',
        title: 'Exemption from rent limits',
        body: 'This property is not subject to the rent limits imposed by Section 1947.12 of the Civil Code and is not subject to the just cause requirements of Section 1946.2 of the Civil Code. This property meets the requirements of Sections 1947.12 (d)(5) and 1946.2 (e)(8) of the Civil Code and the owner is not any of the following: (1) a real estate investment trust, as defined by Section 856 of the Internal Revenue Code; (2) a corporation; or (3) a limited liability company in which at least one member is a corporation.',
        replaces: 'rent-limits',
        cite: 'Cal. Civ. Code § 1946.2(f)',
        url: 'https://california.public.law/codes/civil_code_section_1946.2',
      },
    ],
  },
  CO: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Colo. Rev. Stat. § 38-12-103(1)',
        'https://content.leg.colorado.gov/sites/default/files/documents/2025A/bills/2025a_1249_enr.pdf',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        '21 days (28 days once the tenancy has lasted six months, 91 days once it has lasted a year)',
        'Colo. Rev. Stat. § 13-40-107(1)',
        'https://law.justia.com/codes/colorado/title-13/forcible-entry-and-detainer/article-40/section-13-40-107/',
      ),
      tenant_notice_period: rule(
        '21 days (28 days once the tenancy has lasted six months, 91 days once it has lasted a year)',
        'Colo. Rev. Stat. § 13-40-107(1)',
        'https://law.justia.com/codes/colorado/title-13/forcible-entry-and-detainer/article-40/section-13-40-107/',
      ),
    },
    depositMonths: {
      months: 2,
      cite: 'Colo. Rev. Stat. § 38-12-102.5',
      url: 'https://leg.colorado.gov/bills/sb26-054',
    },
    graceDays: {
      days: 7,
      cite: 'Colo. Rev. Stat. § 38-12-105(1)',
      url: 'https://law.justia.com/codes/colorado/title-38/tenants-and-landlords/article-12/part-1/section-38-12-105/',
    },
    lateFeeCap: {
      percent: 5,
      ofUnpaid: true,
      flat: 50,
      take: 'greater',
      cite: 'Colo. Rev. Stat. § 38-12-105(1)',
      url: 'https://law.justia.com/codes/colorado/title-38/tenants-and-landlords/article-12/part-1/section-38-12-105/',
    },
    fees: { returnedPaymentFee: '20' },
    disclosures: [
      {
        id: 'habitability',
        title: 'Safe and healthy housing',
        body: 'Every tenant is entitled to safe and healthy housing under Colorado’s warranty of habitability. A landlord is prohibited by law from retaliating against a tenant in any manner for reporting unsafe conditions, requesting repairs or seeking to enjoy the right to safe and healthy housing.',
        bold: true,
        cite: 'Colo. S.B. 24-094 (2024), codified in Colo. Rev. Stat. tit. 38, art. 12, pt. 5',
        url: 'https://content.leg.colorado.gov/sites/default/files/documents/2024A/bills/2024a_094_enr.pdf',
      },
      {
        id: 'repair-notice',
        title: 'Unsafe conditions',
        body: 'Send written notice of an unsafe or uninhabitable condition to {{landlord_address}} or {{landlord_email}}. Envíe el aviso por escrito de una condición insegura o inhabitable a {{landlord_address}} o {{landlord_email}}.',
        cite: 'Colo. S.B. 24-094 (2024), codified in Colo. Rev. Stat. tit. 38, art. 12, pt. 5',
        url: 'https://content.leg.colorado.gov/sites/default/files/documents/2024A/bills/2024a_094_enr.pdf',
      },
      {
        id: 'radon',
        title: 'Radon',
        body: 'Before Tenant signs, Landlord will give Tenant the state’s radon warning and brochure, with any known test results and mitigation details, and Tenant will sign for them.',
        cite: 'Colo. Rev. Stat. § 38-12-803',
        url: 'https://law.justia.com/codes/colorado/title-38/tenants-and-landlords/article-12/part-8/section-38-12-803/',
      },
      {
        id: 'income',
        title: 'Source of income',
        body: 'Colorado law prohibits housing discrimination based on source of income. A landlord who is not exempt must accept any lawful and verifiable source of payment, including government or private assistance. See C.R.S. § 24-34-502.',
        cite: 'Colo. Rev. Stat. § 38-12-801(2.5)',
        url: 'https://law.justia.com/codes/colorado/title-38/tenants-and-landlords/article-12/part-8/section-38-12-801/',
      },
    ],
  },
  CT: {
    rules: {
      deposit_return_period: rule(
        '21 days',
        'Conn. Gen. Stat. § 47a-21(d)(2)',
        'https://www.cga.ct.gov/2025/pub/chap_831.htm',
      ),
      entry_notice: rule(
        'reasonable notice',
        'Conn. Gen. Stat. § 47a-16',
        'https://law.justia.com/codes/connecticut/title-47a/chapter-830/section-47a-16/',
      ),
      landlord_notice_period: rule(
        '3 days',
        'Conn. Gen. Stat. § 47a-23',
        'https://www.cga.ct.gov/2026/sup/chap_832.htm',
        '30 days',
      ),
    },
    depositMonths: {
      months: 2,
      note: 'one month if Tenant is 62 or older',
      cite: 'Conn. Gen. Stat. § 47a-21(b)',
      url: 'https://www.cga.ct.gov/2025/pub/chap_831.htm',
    },
    graceDays: {
      days: 9,
      cite: 'Conn. Gen. Stat. § 47a-15a',
      url: 'https://www.cga.ct.gov/2023/act/pa/pdf/2023PA-00207-R00SB-00998-PA.pdf',
    },
    lateFeeCap: {
      percent: 5,
      ofUnpaid: true,
      flat: 50,
      take: 'lesser',
      cite: 'Conn. Gen. Stat. § 47a-15a',
      url: 'https://www.cga.ct.gov/2023/act/pa/pdf/2023PA-00207-R00SB-00998-PA.pdf',
    },
    fees: { returnedPaymentFee: '20' },
    disclosures: [
      {
        id: 'sprinklers',
        title: 'Fire sprinklers',
        body: 'Fire sprinkler system in the building: {{sprinkler_status}}.',
        includeWhen: 'MULTI_UNIT',
        bold: true,
        cite: 'Conn. Gen. Stat. § 47a-3f',
        url: 'https://www.cga.ct.gov/current/pub/chap_830.htm',
      },
    ],
  },
  DE: {
    rules: {
      deposit_return_period: rule(
        '20 days',
        '25 Del. C. § 5514(f)',
        'https://law.justia.com/codes/delaware/title-25/chapter-55/section-5514/',
      ),
      entry_notice: rule(
        'at least 48 hours’ notice',
        '25 Del. C. § 5509',
        'https://law.justia.com/codes/delaware/title-25/chapter-55/section-5509/',
      ),
      landlord_notice_period: rule(
        '60 days',
        '25 Del. C. § 5106',
        'https://delcode.delaware.gov/title25/title25.pdf',
      ),
      tenant_notice_period: rule(
        '60 days',
        '25 Del. C. § 5106',
        'https://delcode.delaware.gov/title25/title25.pdf',
      ),
    },
    depositMonths: {
      months: 1,
      note: 'for leases of a year or longer',
      cite: '25 Del. C. § 5514(a)',
      url: 'https://law.justia.com/codes/delaware/title-25/chapter-55/section-5514/',
    },
    graceDays: {
      days: 5,
      cite: '25 Del. C. § 5501(d)',
      url: 'https://delcode.delaware.gov/title25/c055/index.html',
    },
    lateFeeCap: {
      percent: 5,
      cite: '25 Del. C. § 5501(d)',
      url: 'https://delcode.delaware.gov/title25/c055/index.html',
    },
    disclosures: [
      {
        id: 'code-summary',
        title: 'Landlord-Tenant Code summary',
        body: 'Landlord will give Tenant the Attorney General’s summary of the Landlord-Tenant Code when the tenancy begins.',
        cite: '25 Del. C. § 5118',
        url: 'https://delcode.delaware.gov/title25/c051/sc01/index.html',
      },
    ],
  },
  DC: {
    rules: {
      deposit_return_period: rule(
        '45 days',
        'D.C. Code § 42-3502.17',
        'https://code.dccouncil.gov/us/dc/council/code/sections/42-3502.17',
      ),
      entry_notice: rule(
        'at least 48 hours’ written notice',
        'D.C. Code § 42-3505.51',
        'https://code.dccouncil.gov/us/dc/council/code/sections/42-3505.51',
      ),
      landlord_notice_period: rule(
        'the time the law requires',
        'D.C. Code §§ 42-3202, 42-3505.01',
        'https://code.dccouncil.gov/us/dc/council/code/sections/42-3202',
      ),
      tenant_notice_period: rule(
        '30 days',
        'D.C. Code §§ 42-3202, 42-3505.01',
        'https://code.dccouncil.gov/us/dc/council/code/sections/42-3202',
      ),
    },
    depositMonths: {
      months: 1,
      cite: 'D.C. Mun. Regs. tit. 14, § 308.2',
      url: 'https://ota.dc.gov/sites/default/files/2026-09/2026.09.25_TBR_Revision_Final%5B1%5D.pdf',
    },
    graceDays: {
      days: 5,
      cite: 'D.C. Code § 42-3505.31',
      url: 'https://code.dccouncil.gov/us/dc/council/code/sections/42-3505.31',
    },
    lateFeeCap: {
      percent: 5,
      cite: 'D.C. Code § 42-3505.31',
      url: 'https://code.dccouncil.gov/us/dc/council/code/sections/42-3505.31',
    },
    disclosures: [
      {
        id: 'rental-form',
        title: 'Rental disclosure form',
        body: 'Before Tenant signs, Landlord will give Tenant the Rent Administrator’s disclosure form. It states the rent control status, pending petitions, surcharges and recent housing code violations.',
        cite: 'D.C. Code § 42-3502.22',
        url: 'https://code.dccouncil.gov/us/dc/council/code/sections/42-3502.22',
      },
      {
        id: 'bill-of-rights',
        title: 'Tenant Bill of Rights',
        body: 'Landlord will give Tenant the District’s Tenant Bill of Rights before Tenant signs.',
        cite: 'D.C. Code § 42-3502.22(b)(1)(L)',
        url: 'https://code.dccouncil.gov/us/dc/council/code/sections/42-3502.22',
      },
      {
        id: 'mold',
        title: 'Mold',
        body: 'Indoor mold Landlord has known of in the last three years: {{mold_history}}.',
        cite: 'D.C. Code § 42-3502.22',
        url: 'https://code.dccouncil.gov/us/dc/council/code/sections/42-3502.22',
      },
    ],
  },
  FL: {
    rules: {
      deposit_return_period: rule(
        '15 days (30 days if Landlord makes deductions)',
        'Fla. Stat. § 83.49',
        'https://www.flsenate.gov/Laws/Statutes/2025/83.49',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'Fla. Stat. § 83.53(2)',
        'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0000-0099%2F0083%2FSections%2F0083.53.html',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Fla. Stat. § 83.57(3)',
        'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0000-0099%2F0083%2FSections%2F0083.57.html',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Fla. Stat. § 83.57(3)',
        'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0000-0099%2F0083%2FSections%2F0083.57.html',
      ),
    },
    disclosures: [
      {
        id: 'radon',
        title: 'Radon gas',
        body: 'Radon is a naturally occurring radioactive gas that, when it has accumulated in a building in sufficient quantities, may present health risks to persons who are exposed to it over time. Levels of radon that exceed federal and state guidelines have been found in buildings in Florida. Additional information regarding radon and radon testing may be obtained from your county health department.',
        cite: 'Fla. Stat. § 404.056(5)',
        url: 'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0400-0499%2F0404%2FSections%2F0404.056.html',
      },
      {
        id: 'flood',
        title: 'Flood disclosure',
        body: 'If this lease is for a year or longer, Landlord will give Tenant the state’s flood disclosure before Tenant signs.',
        cite: 'Fla. Stat. § 83.512',
        url: 'https://www.flsenate.gov/Laws/Statutes/2025/Chapter83/All',
      },
      {
        id: 'deposit-account',
        title: 'Deposit account',
        body: 'Landlord will hold the security deposit and any pet deposit at {{deposit_institution}}. Within 30 days after receiving a deposit, Landlord will give Tenant the deposit notice state law requires.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Fla. Stat. § 83.49(2)',
        url: 'https://www.flsenate.gov/Laws/Statutes/2026/0083.49',
      },
    ],
  },
  GA: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Ga. Code Ann. § 44-7-34',
        'https://codes.findlaw.com/ga/title-44-property/ga-code-sect-44-7-34/',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        '60 days',
        'Ga. Code Ann. § 44-7-7',
        'https://law.justia.com/codes/georgia/title-44/chapter-7/article-1/section-44-7-7/',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Ga. Code Ann. § 44-7-7',
        'https://law.justia.com/codes/georgia/title-44/chapter-7/article-1/section-44-7-7/',
      ),
    },
    depositMonths: {
      months: 2,
      cite: 'Ga. Code Ann. § 44-7-30.1',
      url: 'https://law.justia.com/codes/georgia/title-44/chapter-7/article-2/section-44-7-30-1/',
    },
    disclosures: [
      {
        id: 'damage-list',
        title: 'Existing damage',
        body: 'Before Tenant pays a deposit, Landlord will give Tenant a complete written list of existing damage to check against the Premises and keep.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Ga. Code Ann. § 44-7-33',
        url: 'https://law.justia.com/codes/georgia/title-44/chapter-7/article-2/section-44-7-33/',
      },
      {
        id: 'flood',
        title: 'Past flooding',
        body: 'Before Tenant signs, Landlord will tell Tenant in writing if flooding has damaged the living space at least three times in the last five years.',
        cite: 'Ga. Code Ann. § 44-7-20',
        url: 'https://law.justia.com/codes/georgia/title-44/chapter-7/article-1/',
      },
    ],
  },
  HI: {
    rules: {
      deposit_return_period: rule(
        '14 days',
        'Haw. Rev. Stat. § 521-44',
        'https://www.capitol.hawaii.gov/hrscurrent/Vol12_Ch0501-0588/HRS0521/HRS_0521-0044.htm',
      ),
      entry_notice: rule(
        'at least 2 days’ notice',
        'Haw. Rev. Stat. § 521-53',
        'https://www.capitol.hawaii.gov/hrscurrent/vol12_ch0501-0588/HRS0521/HRS_0521-0053.htm',
      ),
      landlord_notice_period: rule(
        '45 days',
        'Haw. Rev. Stat. § 521-71',
        'https://www.capitol.hawaii.gov/hrscurrent/vol12_ch0501-0588/HRS0521/HRS_0521-0071.htm',
      ),
      tenant_notice_period: rule(
        '28 days',
        'Haw. Rev. Stat. § 521-71',
        'https://www.capitol.hawaii.gov/hrscurrent/vol12_ch0501-0588/HRS0521/HRS_0521-0071.htm',
      ),
    },
    depositMonths: {
      months: 1,
      cite: 'Haw. Rev. Stat. § 521-44',
      url: 'https://www.capitol.hawaii.gov/hrscurrent/Vol12_Ch0501-0588/HRS0521/HRS_0521-0044.htm',
    },
    lateFeeCap: {
      percent: 8,
      ofUnpaid: true,
      cite: 'Haw. Rev. Stat. § 521-21(f)',
      url: 'https://www.capitol.hawaii.gov/hrscurrent/vol12_ch0501-0588/HRS0521/HRS_0521-0021.htm',
    },
    disclosures: [
      {
        id: 'tax-number',
        title: 'Excise tax number',
        body: 'Landlord’s Hawaii general excise tax number is {{landlord_tax_id}}.',
        cite: 'Haw. Rev. Stat. § 521-43',
        url: 'https://data.capitol.hawaii.gov/hrscurrent/Vol12_Ch0501-0588/HRS0521/HRS_0521-0043.htm',
      },
      {
        id: 'condition',
        title: 'Condition record',
        body: 'Before Tenant moves in, Landlord will give Tenant a written record of the condition of the Premises and of any furnishings or appliances.',
        cite: 'Haw. Rev. Stat. § 521-42',
        url: 'https://www.capitol.hawaii.gov/hrscurrent/Vol12_Ch0501-0588/HRS0521/HRS_0521-0042.htm',
      },
    ],
  },
  ID: {
    rules: {
      deposit_return_period: rule(
        '21 days',
        'Idaho Code § 6-321(2)',
        'https://legislature.idaho.gov/statutesrules/idstat/title6/t6ch3/sect6-321/',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        'one month',
        'Idaho Code § 55-208',
        'https://legislature.idaho.gov/statutesrules/idstat/title55/t55ch2/sect55-208/',
      ),
      tenant_notice_period: rule(
        'one month',
        'Idaho Code § 55-208',
        'https://legislature.idaho.gov/statutesrules/idstat/title55/t55ch2/sect55-208/',
      ),
    },
    fees: { returnedPaymentFee: '20' },
  },
  IL: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        '765 ILCS 710/1',
        'https://ilga.gov/documents/legislation/ilcs/documents/076507100K1.htm',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        '30 days',
        '735 ILCS 5/9-207(b)',
        'https://ilga.gov/documents/legislation/ilcs/documents/073500050K9-207.htm',
      ),
    },
    disclosures: [
      {
        id: 'safer-homes',
        title: 'Safer Homes summary',
        body: 'Landlord will attach the state’s Summary of Rights for Safer Homes to the front of this lease, and each person signing as Tenant will sign it.',
        cite: '765 ILCS 752/20',
        url: 'https://dhr.illinois.gov/compliance/real-estate-and-housing/summary-of-rights-for-safer-homes-act.html',
      },
      {
        id: 'fees',
        title: 'Mandatory fees',
        body: 'Tenant owes no mandatory fee that is missing from the charges at the start of this lease.',
        cite: '765 ILCS 705/35',
        url: 'https://www.ilga.gov/Documents/legislation/ilcs/documents/076507050K35.htm',
      },
      {
        id: 'flood',
        title: 'Flood risk',
        body: 'The Premises are {{flood_zone_status}}. Flooding of the home or its parking areas that Landlord knows of: {{flood_history}}.',
        cite: '765 ILCS 705/25',
        url: 'https://ilga.gov/legislation/ilcs/documents/076507050K25.htm',
      },
      {
        id: 'radon',
        title: 'Radon',
        body: 'Before Tenant signs, Landlord will give Tenant the state’s radon pamphlet, the radon disclosure form and any records of a radon hazard.',
        cite: '420 ILCS 46/26',
        url: 'https://ilga.gov/documents/legislation/ilcs/documents/042000460K26.htm',
      },
    ],
  },
  IN: {
    rules: {
      deposit_return_period: rule(
        '45 days',
        'Ind. Code §§ 32-31-3-12, 32-31-3-14, 32-31-3-15',
        'https://iga.in.gov/ic/2026/Title_32/Article_31.pdf',
      ),
      entry_notice: rule(
        'reasonable notice',
        'Ind. Code § 32-31-5-6(f)-(g)',
        'https://law.justia.com/codes/indiana/title-32/article-31/chapter-5/section-32-31-5-6/',
      ),
      landlord_notice_period: rule(
        'one month',
        'Ind. Code § 32-31-1-1',
        'https://law.justia.com/codes/indiana/title-32/article-31/chapter-1/section-32-31-1-1/',
      ),
    },
  },
  IA: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Iowa Code § 562A.12(3)-(4)',
        'https://www.legis.iowa.gov/docs/code/562A.12.pdf',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'Iowa Code § 562A.19',
        'https://www.legis.iowa.gov/docs/code/562A.19.pdf',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Iowa Code § 562A.34',
        'https://www.legis.iowa.gov/docs/code/562A.34.pdf',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Iowa Code § 562A.34',
        'https://www.legis.iowa.gov/docs/code/562A.34.pdf',
      ),
    },
    depositMonths: {
      months: 2,
      cite: 'Iowa Code § 562A.12(1)',
      url: 'https://www.legis.iowa.gov/docs/code/562A.12.pdf',
    },
    lateFeeCap: {
      flat: 60,
      flatOver: { rent: 700, flat: 100 },
      cite: 'Iowa Code § 562A.9(4)',
      url: 'https://www.legis.iowa.gov/docs/code/2026/562A.html',
    },
    disclosures: [
      {
        id: 'utility-charges',
        title: 'Utility charges',
        body: 'Before Tenant signs, Landlord will explain the rates and charges for any utility Tenant does not pay directly to the utility company.',
        cite: 'Iowa Code § 562A.13',
        url: 'https://www.legis.iowa.gov/docs/code/562A.13.pdf',
      },
      {
        id: 'contaminated-site',
        title: 'Contaminated sites',
        body: 'Before the tenancy starts, Landlord will tell Tenant in writing if the property is on the federal (CERCLA) list of contaminated sites.',
        cite: 'Iowa Code § 562A.13',
        url: 'https://www.legis.iowa.gov/docs/code/562A.13.pdf',
      },
    ],
  },
  KS: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Kan. Stat. Ann. § 58-2550(b)',
        'https://www.ksrevisor.gov/statutes/chapters/ch58/058_025_0050.html',
      ),
      entry_notice: rule(
        'reasonable notice',
        'Kan. Stat. Ann. § 58-2557',
        'https://kslegislature.gov/li_2020/b2019_20/statute/058_000_0000_chapter/058_025_0000_article/058_025_0057_section/058_025_0057_k/',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Kan. Stat. Ann. § 58-2570',
        'https://codes.findlaw.com/ks/chapter-58-personal-and-real-property/ks-st-sect-58-2570/',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Kan. Stat. Ann. § 58-2570',
        'https://codes.findlaw.com/ks/chapter-58-personal-and-real-property/ks-st-sect-58-2570/',
      ),
      move_in_report_days: rule(
        '5',
        'Kan. Stat. Ann. § 58-2548',
        'https://ksrevisor.gov/statutes/chapters/ch58/058_025_0048.html',
      ),
    },
    depositMonths: {
      months: 1,
      note: 'one and a half months if furnished',
      cite: 'Kan. Stat. Ann. § 58-2550(a)',
      url: 'https://www.ksrevisor.gov/statutes/chapters/ch58/058_025_0050.html',
    },
  },
  KY: {
    rules: {
      entry_notice: rule(
        'at least 2 days’ notice',
        'Ky. Rev. Stat. § 383.615',
        'https://codes.findlaw.com/ky/title-xxxii-ownership-and-conveyance-of-property/ky-rev-st-sect-383-615/',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Ky. Rev. Stat. § 383.695(2)',
        'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=35756',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Ky. Rev. Stat. § 383.695(2)',
        'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=35756',
      ),
    },
    disclosures: [
      {
        id: 'deposit-account',
        title: 'Deposit account',
        body: 'Landlord will hold the security deposit and any pet deposit at {{deposit_institution}}, account number {{deposit_account}}.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Ky. Rev. Stat. § 383.580(1)',
        url: 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=35733',
      },
      {
        id: 'damage-list',
        title: 'Existing damage',
        body: 'Before Tenant pays a deposit, Landlord will give Tenant a complete list of existing damage with the estimated cost to repair it.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Ky. Rev. Stat. § 383.580(2)',
        url: 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=35733',
      },
    ],
  },
  LA: {
    rules: {
      deposit_return_period: rule(
        'one month',
        'La. Stat. Ann. § 9:3251(A)',
        'https://legis.la.gov/legis/ViewDocument.aspx?d=1484270',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        '10 days',
        'La. Civ. Code art. 2728',
        'https://legis.la.gov/Legis/law.aspx?d=109792',
        '30 days',
      ),
      tenant_notice_period: rule(
        '10 days',
        'La. Civ. Code art. 2728',
        'https://legis.la.gov/Legis/law.aspx?d=109792',
        '30 days',
      ),
    },
    disclosures: [
      {
        id: 'foreclosure',
        title: 'Pending foreclosure',
        body: 'Before Tenant signs, Landlord will tell Tenant in writing of any foreclosure action pending against the Premises, with the court, case name and docket number.',
        cite: 'La. Stat. Ann. § 9:3260.1',
        url: 'https://legis.la.gov/legis/Law.aspx?d=859066',
      },
    ],
  },
  ME: {
    rules: {
      deposit_return_period: rule(
        '30 days (21 days if this lease is month to month by then)',
        'Me. Rev. Stat. tit. 14, § 6033(2)',
        'https://legislature.maine.gov/legis/statutes/14/title14sec6033.html',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'Me. Rev. Stat. tit. 14, § 6025(2)',
        'https://legislature.maine.gov/legis/statutes/14/title14sec6025.html',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Me. Rev. Stat. tit. 14, § 6002',
        'https://legislature.maine.gov/legis/statutes/14/title14sec6002.html',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Me. Rev. Stat. tit. 14, § 6002',
        'https://legislature.maine.gov/legis/statutes/14/title14sec6002.html',
      ),
    },
    depositMonths: {
      months: 2,
      cite: 'Me. Rev. Stat. tit. 14, § 6032',
      url: 'https://legislature.maine.gov/statutes/14/title14sec6032.html',
    },
    graceDays: {
      days: 15,
      cite: 'Me. Rev. Stat. tit. 14, § 6028',
      url: 'https://www.mainelegislature.org/legis/statutes/14/title14sec6028.html',
    },
    lateFeeCap: {
      percent: 4,
      cite: 'Me. Rev. Stat. tit. 14, § 6028',
      url: 'https://www.mainelegislature.org/legis/statutes/14/title14sec6028.html',
    },
    disclosures: [
      {
        id: 'radon',
        title: 'Radon',
        body: 'Before Tenant signs, Landlord will give Tenant the state’s radon disclosure, with the latest test results and any mitigation, and Tenant will sign for it.',
        cite: 'Me. Rev. Stat. tit. 14, § 6030-D',
        url: 'https://www.mainelegislature.org/legis/statutes/14/title14sec6030-D.html',
      },
      {
        id: 'energy',
        title: 'Energy efficiency',
        body: 'Landlord and Tenant will sign the state’s energy efficiency disclosure before Tenant signs this lease or pays a deposit.',
        includeWhen: 'TENANT_UTILITIES',
        cite: 'Me. Rev. Stat. tit. 14, § 6030-C',
        url: 'https://www.mainelegislature.org/legis/statutes/14/title14sec6030-C.html',
      },
      {
        id: 'late-fee',
        title: 'Late fee limit',
        body: 'State law allows a late fee of up to 4% of one month’s rent. Tenant never owes more than that.',
        includeWhen: 'LATE_FEE',
        cite: 'Me. Rev. Stat. tit. 14, § 6028',
        url: 'https://www.mainelegislature.org/legis/statutes/14/title14sec6028.html',
      },
      {
        id: 'bed-bugs',
        title: 'Bed bugs',
        body: 'Before Tenant signs, Landlord will tell Tenant if an adjacent unit has bed bugs or is being treated for them. If Tenant asks, Landlord will give the last date the Premises were inspected and found free of bed bugs.',
        includeWhen: 'MULTI_UNIT',
        cite: 'Me. Rev. Stat. tit. 14, § 6021-A',
        url: 'https://www.mainelegislature.org/legis/statutes/14/title14sec6021-a.html',
      },
    ],
  },
  MD: {
    rules: {
      deposit_return_period: rule(
        '45 days',
        'Md. Code Ann., Real Prop. § 8-203',
        'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=grp&section=8-203',
      ),
      entry_notice: rule(
        'at least 24 hours’ written notice',
        'Md. Code Ann., Real Prop. § 8-221',
        'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=grp&section=8-221',
      ),
      landlord_notice_period: rule(
        '60 days',
        'Md. Code Ann., Real Prop. § 8-402(c)',
        'https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/8-402.pdf',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Md. Code Ann., Real Prop. § 8-402(c)',
        'https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/8-402.pdf',
      ),
    },
    depositMonths: {
      months: 1,
      cite: 'Md. Code Ann., Real Prop. § 8-203(b)',
      url: 'https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/8-203.pdf',
    },
    lateFeeCap: {
      percent: 5,
      ofUnpaid: true,
      cite: 'Md. Code Ann., Real Prop. § 8-208(d)',
      url: 'https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/8-208.pdf',
    },
    disclosures: [
      {
        id: 'bill-of-rights',
        title: 'Tenants’ Bill of Rights',
        body: 'Landlord will attach the current Maryland Tenants’ Bill of Rights to this lease.',
        cite: 'Md. Code Ann., Real Prop. § 8-208(c)(4)',
        url: 'https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/8-208.pdf',
      },
      {
        id: 'habitable',
        title: 'Condition of the premises',
        body: 'Landlord will make the Premises available in a condition permitting habitation, with reasonable safety.',
        cite: 'Md. Code Ann., Real Prop. § 8-208(c)',
        url: 'https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/8-208.pdf',
      },
      {
        id: 'mold',
        title: 'Mold',
        body: 'Landlord will give Tenant the state’s mold pamphlet when Tenant signs, and Tenant will sign a receipt for it.',
        cite: 'Md. Code Ann., Real Prop. § 8-220',
        url: 'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=grp&section=8-220',
      },
      {
        id: 'deposit-receipt',
        title: 'Deposit receipt',
        body: 'Landlord will give Tenant a receipt for each deposit. It explains Tenant’s right to move-in and move-out inspections and to an itemized list of damage, and what Landlord owes for missing a deadline.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Md. Code Ann., Real Prop. § 8-203.1',
        url: 'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=grp&section=8-203.1',
      },
      {
        id: 'utility-billing',
        title: 'Shared utility bills',
        body: 'If a utility bill is divided among units, Landlord will give Tenant the method, the last two bills and last year’s average monthly bill before Tenant signs.',
        includeWhen: 'MULTI_UNIT',
        cite: 'Md. Code Ann., Real Prop. § 8-212.4',
        url: 'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=grp&section=8-212.4',
      },
    ],
  },
  MA: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Mass. Gen. Laws ch. 186, § 15B(4)',
        'https://www.mass.gov/info-details/mass-general-laws-c186-ss-15b',
      ),
      entry_notice: rule(
        'at least 48 hours’ notice',
        '105 Mass. Code Regs. 410.003(E)',
        'https://www.law.cornell.edu/regulations/massachusetts/105-CMR-410-003',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Mass. Gen. Laws ch. 186, § 12',
        'https://malegislature.gov/Laws/GeneralLaws/PartII/TitleI/Chapter186/Section12',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Mass. Gen. Laws ch. 186, § 12',
        'https://malegislature.gov/Laws/GeneralLaws/PartII/TitleI/Chapter186/Section12',
      ),
      move_in_report_days: rule(
        '15',
        'Mass. Gen. Laws ch. 186, § 15B(2)(c)',
        'https://www.mass.gov/info-details/mandatory-statement-of-condition',
      ),
    },
    depositMonths: {
      months: 1,
      cite: 'Mass. Gen. Laws ch. 186, § 15B(1)(b)(iii)',
      url: 'https://www.mass.gov/info-details/mass-general-laws-c186-ss-15b',
    },
    graceDays: {
      days: 30,
      cite: 'Mass. Gen. Laws ch. 186, § 15B(1)(c)',
      url: 'https://www.mass.gov/info-details/mass-general-laws-c186-ss-15b',
    },
    disclosures: [
      {
        id: 'maintenance-contact',
        title: 'Owner and maintenance',
        body: '{{landlord_name}}, {{landlord_address}}, {{landlord_phone}}, is responsible for Landlord’s repairs and accepts violation notices and legal papers.',
        cite: '940 Mass. Code Regs. 3.17(3)(b)',
        url: 'https://www.law.cornell.edu/regulations/massachusetts/940-CMR-3-17',
      },
      {
        id: 'deposit-rights',
        title: 'Deposit rights',
        body: 'Landlord will hold the security deposit and any pet deposit in a separate, interest-bearing account, give Tenant a receipt with the bank’s name and the account number, and pay the interest state law requires.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: '940 Mass. Code Regs. 3.17(3)(b)',
        url: 'https://www.law.cornell.edu/regulations/massachusetts/940-CMR-3-17',
      },
      {
        id: 'condition',
        title: 'Statement of condition',
        body: 'Landlord will give Tenant a signed statement of the condition of the Premises when Landlord receives a deposit or within 10 days after the tenancy starts, whichever is later.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Mass. Gen. Laws ch. 186, § 15B(2)(c)',
        url: 'https://www.mass.gov/info-details/mandatory-statement-of-condition',
      },
    ],
  },
  MI: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Mich. Comp. Laws § 554.609',
        'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-554-609',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        'one month',
        'Mich. Comp. Laws § 554.134(1)',
        'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-554-134',
      ),
      tenant_notice_period: rule(
        'one month',
        'Mich. Comp. Laws § 554.134(1)',
        'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-554-134',
      ),
      move_in_report_days: rule(
        '7',
        'Mich. Comp. Laws § 554.608',
        'https://legislature.mi.gov/documents/mcl/pdf/mcl-554-608.pdf',
      ),
    },
    depositMonths: {
      months: 1.5,
      cite: 'Mich. Comp. Laws § 554.602',
      url: 'https://www.legislature.mi.gov/documents/mcl/pdf/mcl-554-602.pdf',
    },
    disclosures: [
      {
        id: 'truth-in-renting',
        title: 'Truth in Renting',
        body: 'NOTICE: Michigan law establishes rights and obligations for parties to rental agreements. This agreement is required to comply with the Truth in Renting Act. If you have a question about the interpretation or legality of a provision of this agreement, you may want to seek assistance from a lawyer or other qualified person.',
        cite: 'Mich. Comp. Laws § 554.634(2)',
        url: 'https://www.legislature.mi.gov/documents/mcl/pdf/mcl-554-634.pdf',
      },
      {
        id: 'domestic-violence',
        title: 'Domestic violence',
        body: 'A tenant who has a reasonable apprehension of present danger to him or her or his or her child from domestic violence, sexual assault, or stalking may have special statutory rights to seek a release of rental obligation under MCL 554.601b.',
        cite: 'Mich. Comp. Laws § 554.601b',
        url: 'https://renderpdf.legislature.mi.gov/Laws/MCL?objectName=mcl-554-601b',
      },
      {
        id: 'deposit-account',
        title: 'Deposit account',
        body: 'Landlord will hold the security deposit and any pet deposit at {{deposit_institution}}. Within 14 days after Tenant moves in, Landlord will give Tenant the deposit notice state law requires. Tenant will give Landlord a forwarding address in writing within 4 days after moving out.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Mich. Comp. Laws § 554.603',
        url: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-554-603',
      },
      {
        id: 'checklists',
        title: 'Checklist copies',
        body: 'Landlord will give Tenant two blank copies of the move-in checklist.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Mich. Comp. Laws § 554.608',
        url: 'https://legislature.mi.gov/documents/mcl/pdf/mcl-554-608.pdf',
      },
    ],
  },
  MN: {
    rules: {
      deposit_return_period: rule(
        '21 days',
        'Minn. Stat. § 504B.178, subd. 3',
        'https://www.revisor.mn.gov/statutes/cite/504b.178',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'Minn. Stat. § 504B.211',
        'https://www.revisor.mn.gov/statutes/cite/504b.211',
      ),
      landlord_notice_period: rule(
        'one full month',
        'Minn. Stat. § 504B.135',
        'https://www.revisor.mn.gov/statutes/cite/504B/full',
      ),
      tenant_notice_period: rule(
        'one full month',
        'Minn. Stat. § 504B.135',
        'https://www.revisor.mn.gov/statutes/cite/504B/full',
      ),
    },
    lateFeeCap: {
      percent: 8,
      ofUnpaid: true,
      cite: 'Minn. Stat. § 504B.177',
      url: 'https://www.revisor.mn.gov/statutes/cite/504B.177',
    },
  },
  MS: {
    rules: {
      deposit_return_period: rule(
        '45 days',
        'Miss. Code Ann. § 89-8-21',
        'https://codes.findlaw.com/ms/title-89-real-and-personal-property/ms-code-sect-89-8-21/',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        '30 days',
        'Miss. Code Ann. § 89-8-19',
        'https://law.justia.com/codes/mississippi/title-89/chapter-8/section-89-8-19/',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Miss. Code Ann. § 89-8-19',
        'https://law.justia.com/codes/mississippi/title-89/chapter-8/section-89-8-19/',
      ),
    },
  },
  MO: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Mo. Rev. Stat. § 535.300',
        'https://revisor.mo.gov/main/OneSection.aspx?section=535.300',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        'one month',
        'Mo. Rev. Stat. § 441.060',
        'https://revisor.mo.gov/main/OneSection.aspx?section=441.060',
      ),
      tenant_notice_period: rule(
        'one month',
        'Mo. Rev. Stat. § 441.060',
        'https://revisor.mo.gov/main/OneSection.aspx?section=441.060',
      ),
    },
    depositMonths: {
      months: 2,
      cite: 'Mo. Rev. Stat. § 535.300.1',
      url: 'https://law.justia.com/codes/missouri/title-xxxvi/chapter-535/section-535-300/',
    },
    disclosures: [
      {
        id: 'meth',
        title: 'Methamphetamine',
        body: 'Before Tenant signs, Landlord will tell Tenant in writing if Landlord knows methamphetamine was made in the Premises.',
        cite: 'Mo. Rev. Stat. § 441.236',
        url: 'https://revisor.mo.gov/main/OneSection.aspx?section=441.236',
      },
    ],
  },
  MT: {
    rules: {
      deposit_return_period: rule(
        '10 days (30 days if Landlord makes deductions)',
        'Mont. Code Ann. § 70-25-202',
        'https://mca.legmt.gov/bills/mca/title_0700/chapter_0250/part_0020/section_0020/0700-0250-0020-0020.html',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'Mont. Code Ann. § 70-24-312',
        'https://codes.findlaw.com/mt/title-70-property/mt-st-70-24-312/',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Mont. Code Ann. § 70-24-441(2)',
        'https://mca.legmt.gov/bills/mca/title_0700/chapter_0240/part_0040/section_0410/0700-0240-0040-0410.html',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Mont. Code Ann. § 70-24-441(2)',
        'https://mca.legmt.gov/bills/mca/title_0700/chapter_0240/part_0040/section_0410/0700-0240-0040-0410.html',
      ),
    },
    disclosures: [
      {
        id: 'mold',
        title: 'Mold',
        body: 'Before Tenant signs, Landlord will tell Tenant of any mold Landlord knows of in the building and share any mold test results and proof of mitigation.',
        cite: 'Mont. Code Ann. § 70-16-703',
        url: 'https://mca.legmt.gov/bills/mca/title_0700/chapter_0160/part_0070/section_0030/0700-0160-0070-0030.html',
      },
      {
        id: 'condition',
        title: 'Statement of condition',
        body: 'Landlord will give Tenant a signed statement of the condition of the Premises when Tenant signs or when the tenancy begins.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Mont. Code Ann. § 70-25-206',
        url: 'https://mca.legmt.gov/bills/mca/title_0700/chapter_0250/part_0020/section_0060/0700-0250-0020-0060.html',
      },
    ],
  },
  NE: {
    rules: {
      deposit_return_period: rule(
        '14 days',
        'Neb. Rev. Stat. § 76-1416(2)',
        'https://nebraskalegislature.gov/laws/statutes.php?statute=76-1416',
      ),
      entry_notice: rule(
        'at least 24 hours’ written notice',
        'Neb. Rev. Stat. § 76-1423',
        'https://nebraskalegislature.gov/laws/statutes.php?statute=76-1423',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Neb. Rev. Stat. § 76-1437(2)',
        'https://nebraskalegislature.gov/laws/statutes.php?statute=76-1437',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Neb. Rev. Stat. § 76-1437(2)',
        'https://nebraskalegislature.gov/laws/statutes.php?statute=76-1437',
      ),
    },
    depositMonths: {
      months: 1,
      cite: 'Neb. Rev. Stat. § 76-1416(1)',
      url: 'https://nebraskalegislature.gov/laws/statutes.php?statute=76-1416',
    },
    disclosures: [
      {
        id: 'electronic-notices',
        title: 'Electronic notices',
        body: 'Tenant may stop email notices at any time and get paper notices instead.',
        cite: 'Neb. Rev. Stat. § 76-1474 (2025 LB 185)',
        url: 'https://nebraskalegislature.gov/FloorDocs/109/PDF/Slip/LB185.pdf',
      },
    ],
  },
  NV: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Nev. Rev. Stat. § 118A.242',
        'https://www.leg.state.nv.us/nrs/nrs-118a.html',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'Nev. Rev. Stat. § 118A.330',
        'https://www.leg.state.nv.us/nrs/nrs-118a.html',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Nev. Rev. Stat. § 40.251',
        'https://www.leg.state.nv.us/nrs/nrs-040.html',
      ),
    },
    depositMonths: {
      months: 3,
      cite: 'Nev. Rev. Stat. § 118A.242',
      url: 'https://law.justia.com/codes/nevada/chapter-118a/statute-118a-242/',
    },
    graceDays: {
      days: 3,
      cite: 'Nev. Rev. Stat. § 118A.210',
      url: 'https://www.leg.state.nv.us/nrs/nrs-118a.html',
    },
    lateFeeCap: {
      percent: 5,
      cite: 'Nev. Rev. Stat. § 118A.210',
      url: 'https://www.leg.state.nv.us/nrs/nrs-118a.html',
    },
    disclosures: [
      {
        id: 'local-contact',
        title: 'Local contact',
        body: 'Someone in the same county as the Premises, or within 60 miles, answers emergency calls at {{landlord_phone}}.',
        cite: 'Nev. Rev. Stat. § 118A.260',
        url: 'https://www.leg.state.nv.us/nrs/nrs-118a.html',
      },
      {
        id: 'condition',
        title: 'Condition record',
        body: 'The move-in checklist Landlord and Tenant sign is part of this lease.',
        cite: 'Nev. Rev. Stat. § 118A.200(3)',
        url: 'https://law.justia.com/codes/nevada/chapter-118a/statute-118a-200/',
      },
      {
        id: 'nuisance',
        title: 'Nuisance law',
        body: 'NRS 202.470 makes it a misdemeanor to commit or maintain a public nuisance, to refuse a legal duty to remove one, or to knowingly let a building be used for one. Tenant may report a nuisance or a building, safety or health code violation to local authorities.',
        cite: 'Nev. Rev. Stat. § 118A.200(3)',
        url: 'https://www.leg.state.nv.us/nrs/nrs-118a.html',
      },
      {
        id: 'flag',
        title: 'Flag display',
        body: 'Tenant may display the flag of the United States as NRS 118A.325 allows.',
        cite: 'Nev. Rev. Stat. §§ 118A.200(3), 118A.325',
        url: 'https://www.leg.state.nv.us/nrs/nrs-118a.html',
      },
    ],
  },
  NH: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'N.H. Rev. Stat. Ann. § 540-A:7',
        'https://gc.nh.gov/rsa/html/LV/540-A/540-A-mrg.htm',
      ),
      entry_notice: rule(
        'notice that is adequate under the circumstances',
        'N.H. Rev. Stat. Ann. § 540-A:3, V',
        'https://gc.nh.gov/rsa/html/lv/540-a/540-a-3.htm',
      ),
      landlord_notice_period: rule(
        '30 days',
        'N.H. Rev. Stat. Ann. §§ 540:3, 540:11',
        'https://gc.nh.gov/rsa/html/lv/540/540-mrg.htm',
      ),
      tenant_notice_period: rule(
        '30 days',
        'N.H. Rev. Stat. Ann. §§ 540:3, 540:11',
        'https://gc.nh.gov/rsa/html/lv/540/540-mrg.htm',
      ),
      move_in_report_days: rule(
        '5',
        'N.H. Rev. Stat. Ann. § 540-A:6',
        'https://gc.nh.gov/rsa/html/LV/540-A/540-A-6.htm',
      ),
    },
    depositMonths: {
      months: 1,
      withPets: true,
      cite: 'N.H. Rev. Stat. Ann. § 540-A:6, I(a)',
      url: 'https://gc.nh.gov/rsa/html/LV/540-A/540-A-6.htm',
    },
    disclosures: [
      {
        id: 'deposit-receipt',
        title: 'Deposit receipt',
        body: 'Landlord will give Tenant a signed receipt that states the amount of each deposit and where it is held.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'N.H. Rev. Stat. Ann. § 540-A:6',
        url: 'https://gc.nh.gov/rsa/html/LV/540-A/540-A-6.htm',
      },
    ],
  },
  NJ: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'N.J. Stat. Ann. § 46:8-21.1',
        'https://www.nj.gov/dca/codes/publications/pdf_lti/sdepsit_law.pdf',
      ),
      entry_notice: rule(
        'at least one day’s notice',
        'N.J. Admin. Code § 5:10-5.1',
        'https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-5-10-5-1',
      ),
      landlord_notice_period: rule(
        'one month',
        'N.J. Stat. Ann. §§ 2A:18-61.1, 2A:18-61.2',
        'https://www.nj.gov/dca/codes/publications/pdf_lti/grnds_for_evicti_bulltin.pdf',
      ),
    },
    depositMonths: {
      months: 1.5,
      withPets: true,
      cite: 'N.J. Stat. Ann. § 46:8-21.2',
      url: 'https://law.justia.com/codes/new-jersey/title-46/section-46-8-21-2/',
    },
    fees: { graceDays: 7 },
    disclosures: [
      {
        id: 'flood',
        title: 'Flood risk',
        body: 'Before Tenant signs, Landlord will give Tenant the state’s flood risk notice as a separate document, and Tenant will sign for it.',
        cite: 'N.J. Stat. Ann. § 46:8-50',
        url: 'https://law.justia.com/codes/new-jersey/title-46/section-46-8-50/',
      },
      {
        id: 'truth-in-renting',
        title: 'Truth in Renting',
        body: 'Landlord will give Tenant the state’s current Truth in Renting statement before Tenant signs.',
        cite: 'N.J. Stat. Ann. § 46:8-43 et seq.',
        url: 'https://www.nj.gov/dca/codes/publications/pdf_lti/t_i_r.pdf',
      },
      {
        id: 'registration',
        title: 'Landlord registration',
        body: 'Landlord will give Tenant a copy of the property’s certificate of registration when the tenancy starts, unless the property does not have to be registered.',
        cite: 'N.J. Stat. Ann. § 46:8-29',
        url: 'https://law.justia.com/codes/new-jersey/2014/title-46/section-46-8-29/',
      },
      {
        id: 'deposit-account',
        title: 'Deposit account',
        body: 'Landlord will hold the security deposit and any pet deposit at {{deposit_institution}}. Within 30 days after receiving a deposit, Landlord will tell Tenant in writing the account type, interest rate and amount.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'N.J. Stat. Ann. § 46:8-19',
        url: 'https://www.nj.gov/dca/codes/publications/pdf_lti/sdepsit_law.pdf',
      },
    ],
  },
  NM: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'N.M. Stat. Ann. § 47-8-18',
        'https://law.justia.com/codes/new-mexico/chapter-47/article-8/section-47-8-18/',
      ),
      entry_notice: rule(
        'at least 24 hours’ written notice',
        'N.M. Stat. Ann. § 47-8-24',
        'https://law.justia.com/codes/new-mexico/chapter-47/article-8/section-47-8-24/',
      ),
      landlord_notice_period: rule(
        '30 days',
        'N.M. Stat. Ann. § 47-8-37',
        'https://codes.findlaw.com/nm/chapter-47-property-law/nm-st-sect-47-8-37/',
      ),
      tenant_notice_period: rule(
        '30 days',
        'N.M. Stat. Ann. § 47-8-37',
        'https://codes.findlaw.com/nm/chapter-47-property-law/nm-st-sect-47-8-37/',
      ),
    },
    depositMonths: {
      months: 1,
      note: 'for leases under a year',
      cite: 'N.M. Stat. Ann. § 47-8-18(A)',
      url: 'https://law.justia.com/codes/new-mexico/2011/chapter47/article8/section47-8-18',
    },
    lateFeeCap: {
      percent: 5,
      cite: 'N.M. Stat. Ann. § 47-8-15 (2025 SB 267)',
      url: 'https://www.nmlegis.gov/Sessions/25%20Regular/final/SB0267.pdf',
    },
  },
  NY: {
    rules: {
      deposit_return_period: rule(
        '14 days',
        'N.Y. Gen. Oblig. Law § 7-108',
        'https://law.justia.com/codes/new-york/gob/article-7/title-1/7-108/',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        '30 days (60 days once Tenant has lived in the Premises a year, 90 days once it is two years)',
        'N.Y. Real Prop. Law §§ 226-c, 232-b',
        'https://law.justia.com/codes/new-york/rpp/article-7/226-c/',
      ),
      tenant_notice_period: rule(
        'one month',
        'N.Y. Real Prop. Law §§ 226-c, 232-b',
        'https://law.justia.com/codes/new-york/rpp/article-7/226-c/',
      ),
    },
    depositMonths: {
      months: 1,
      cite: 'N.Y. Gen. Oblig. Law § 7-108',
      url: 'https://law.justia.com/codes/new-york/gob/article-7/title-1/7-108/',
    },
    graceDays: {
      days: 5,
      cite: 'N.Y. Real Prop. Law § 238-a(2)',
      url: 'https://www.nysenate.gov/legislation/laws/RPP/238-A',
    },
    lateFeeCap: {
      percent: 5,
      flat: 50,
      take: 'lesser',
      cite: 'N.Y. Real Prop. Law § 238-a(2)',
      url: 'https://www.nysenate.gov/legislation/laws/RPP/238-A',
    },
    fees: { returnedPaymentFee: '20' },
    disclosures: [
      {
        id: 'flood',
        title: 'Flood risk',
        body: 'The Premises are {{flood_zone_status}}. Past flood damage to the Premises: {{flood_history}}. Flood insurance is available to renters through the Federal Emergency Management Agency’s (FEMA’s) National Flood Insurance Program (NFIP) to cover your personal property and contents in the event of a flood. A standard renter’s insurance policy does not typically cover flood damage. You are encouraged to examine your policy to determine whether you are covered.',
        cite: 'N.Y. Real Prop. Law § 231-b',
        url: 'https://www.nysenate.gov/legislation/laws/RPP/231-B',
      },
      {
        id: 'sprinklers',
        title: 'Sprinkler system',
        body: 'Maintained and operative sprinkler system in the Premises: {{sprinkler_status}}.',
        bold: true,
        cite: 'N.Y. Real Prop. Law § 231-a',
        url: 'https://nysenate.gov/legislation/laws/RPP/231-A',
      },
      {
        id: 'good-cause',
        title: 'Good Cause Eviction Law',
        body: 'Landlord will attach the Good Cause Eviction Law notice to this lease. It says whether the Premises are covered and, if not, why.',
        cite: 'N.Y. Real Prop. Law § 231-c',
        url: 'https://www.nysenate.gov/legislation/laws/RPP/231-C',
      },
      {
        id: 'accommodation',
        title: 'Reasonable accommodation',
        body: 'Tenant may ask Landlord for a reasonable modification or accommodation because of a disability. Landlord will give Tenant the state’s notice of this right within 30 days after the tenancy starts.',
        cite: 'N.Y. Exec. Law § 170-d; N.Y. Comp. Codes R. & Regs. tit. 9, § 466.15',
        url: 'https://dhr.ny.gov/system/files/documents/2022/06/466.15-notice-tenants-reasonable-accommodation.pdf',
      },
    ],
  },
  NC: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'N.C. Gen. Stat. § 42-52',
        'https://ncleg.gov/EnactedLegislation/Statutes/PDF/BySection/Chapter_42/GS_42-52.pdf',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        '7 days',
        'N.C. Gen. Stat. § 42-14',
        'https://www.ncleg.gov/enactedlegislation/statutes/html/bychapter/chapter_42.html',
        '30 days',
      ),
      tenant_notice_period: rule(
        '7 days',
        'N.C. Gen. Stat. § 42-14',
        'https://www.ncleg.gov/enactedlegislation/statutes/html/bychapter/chapter_42.html',
        '30 days',
      ),
    },
    depositMonths: {
      months: 2,
      note: 'one and a half months if month to month',
      cite: 'N.C. Gen. Stat. § 42-51(b)',
      url: 'https://ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_42/GS_42-51.html',
    },
    graceDays: {
      days: 5,
      cite: 'N.C. Gen. Stat. § 42-46(a)',
      url: 'https://www.ncleg.gov/EnactedLegislation/Statutes/PDF/BySection/Chapter_42/GS_42-46.pdf',
    },
    lateFeeCap: {
      percent: 5,
      flat: 15,
      take: 'greater',
      cite: 'N.C. Gen. Stat. § 42-46(a)',
      url: 'https://www.ncleg.gov/EnactedLegislation/Statutes/PDF/BySection/Chapter_42/GS_42-46.pdf',
    },
    disclosures: [
      {
        id: 'deposit-account',
        title: 'Deposit account',
        body: 'Landlord will hold the security deposit and any pet deposit at {{deposit_institution}}.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'N.C. Gen. Stat. § 42-50',
        url: 'https://www.ncleg.net/EnactedLegislation/Statutes/HTML/BySection/Chapter_42/GS_42-50.html',
      },
    ],
  },
  ND: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'N.D. Cent. Code § 47-16-07.1',
        'https://law.justia.com/codes/north-dakota/title-47/chapter-47-16/',
      ),
      entry_notice: rule(
        'reasonable notice',
        'N.D. Cent. Code § 47-16-07.3',
        'https://codes.findlaw.com/nd/title-47-property/nd-cent-code-sect-47-16-07-3/',
      ),
      landlord_notice_period: rule(
        'one calendar month',
        'N.D. Cent. Code § 47-16-15',
        'https://codes.findlaw.com/nd/title-47-property/nd-cent-code-sect-47-16-15/',
      ),
      tenant_notice_period: rule(
        'one calendar month',
        'N.D. Cent. Code § 47-16-15',
        'https://codes.findlaw.com/nd/title-47-property/nd-cent-code-sect-47-16-15/',
      ),
    },
    depositMonths: {
      months: 1,
      cite: 'N.D. Cent. Code § 47-16-07.1',
      url: 'https://law.justia.com/codes/north-dakota/title-47/chapter-47-16/',
    },
    disclosures: [
      {
        id: 'condition',
        title: 'Statement of condition',
        body: 'Landlord and Tenant will agree on and sign a written statement of the condition of the Premises when they sign this lease.',
        cite: 'N.D. Cent. Code § 47-16-07.2',
        url: 'https://ndlegis.gov/cencode/t47c16.pdf',
      },
    ],
  },
  OH: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Ohio Rev. Code § 5321.16',
        'https://codes.ohio.gov/ohio-revised-code/section-5321.16',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'Ohio Rev. Code § 5321.04(A)(8)',
        'https://codes.ohio.gov/ohio-revised-code/section-5321.04',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Ohio Rev. Code § 5321.17(B)',
        'https://codes.ohio.gov/ohio-revised-code/section-5321.17',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Ohio Rev. Code § 5321.17(B)',
        'https://codes.ohio.gov/ohio-revised-code/section-5321.17',
      ),
    },
  },
  OK: {
    rules: {
      deposit_return_period: rule(
        '45 days',
        'Okla. Stat. tit. 41, § 115',
        'https://law.justia.com/codes/oklahoma/title-41/section-41-115/',
      ),
      entry_notice: rule(
        'at least one day’s notice',
        'Okla. Stat. tit. 41, § 128',
        'https://www.oscn.net/applications/oscn/DeliverDocument.asp?CiteID=71777',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Okla. Stat. tit. 41, § 111',
        'https://law.justia.com/codes/oklahoma/title-41/section-41-111/',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Okla. Stat. tit. 41, § 111',
        'https://law.justia.com/codes/oklahoma/title-41/section-41-111/',
      ),
    },
    disclosures: [
      {
        id: 'flood',
        title: 'Past flooding',
        body: 'Flooding of the Premises in the last five years that Landlord knows of: {{flood_history}}.',
        cite: 'Okla. Stat. tit. 41, § 113a',
        url: 'https://law.justia.com/codes/oklahoma/title-41/section-41-113a/',
      },
      {
        id: 'meth',
        title: 'Methamphetamine',
        body: 'Before Tenant signs, Landlord will tell Tenant if Landlord knows or should know the Premises were used to make methamphetamine, unless testing shows levels within the state limit.',
        cite: 'Okla. Stat. tit. 41, § 118(C)',
        url: 'https://law.justia.com/codes/oklahoma/title-41/section-41-118/',
      },
    ],
  },
  OR: {
    rules: {
      deposit_return_period: rule(
        '31 days',
        'Or. Rev. Stat. § 90.300',
        'https://codes.findlaw.com/or/title-10-property-rights-and-transactions/or-rev-st-sect-90-300/',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'Or. Rev. Stat. § 90.322',
        'https://oregon.public.law/statutes/ors_90.322',
      ),
      landlord_notice_period: rule(
        '30 days (90 days once Tenant has lived in the Premises a year)',
        'Or. Rev. Stat. § 90.427',
        'https://oregon.public.law/statutes/ors_90.427',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Or. Rev. Stat. § 90.427',
        'https://oregon.public.law/statutes/ors_90.427',
      ),
    },
    graceDays: {
      days: 4,
      cite: 'Or. Rev. Stat. § 90.260',
      url: 'https://oregon.public.law/statutes/ors_90.260',
    },
    disclosures: [
      {
        id: 'shared-utilities',
        title: 'Shared utilities',
        body: 'Before the tenancy starts, Landlord will tell Tenant in writing about any utility Tenant pays for directly that also serves Landlord or other tenants.',
        cite: 'Or. Rev. Stat. § 90.315',
        url: 'https://www.oregonlegislature.gov/bills_laws/ors/ors090.html',
      },
      {
        id: 'co-alarms',
        title: 'Carbon monoxide alarms',
        body: 'If the Premises have a carbon monoxide source, Landlord will give Tenant written instructions for testing the alarms before Tenant moves in.',
        cite: 'Or. Rev. Stat. § 90.316',
        url: 'https://oregon.public.law/statutes/ors_90.316',
      },
      {
        id: 'legal-proceedings',
        title: 'Legal proceedings',
        body: 'If the property has four or fewer units, Landlord will tell Tenant in writing before Tenant signs of any notice of default, or any pending foreclosure, trustee’s sale, contract forfeiture or tax lien proceeding.',
        cite: 'Or. Rev. Stat. § 90.310',
        url: 'https://oregon.public.law/statutes/ors_90.310',
      },
    ],
  },
  PA: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        '68 Pa. Stat. § 250.512',
        'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1951/0/0020.005.000.012.000..HTM',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        '15 days',
        '68 Pa. Stat. § 250.501(b)',
        'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1951/0/0020.005.000.001.000..HTM',
        '30 days',
      ),
    },
    depositMonths: {
      months: 2,
      note: 'one month after the first year',
      cite: '68 Pa. Stat. § 250.511a',
      url: 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1951/0/0020.005.000.011.001..HTM',
    },
  },
  RI: {
    rules: {
      deposit_return_period: rule(
        '20 days',
        'R.I. Gen. Laws § 34-18-19',
        'https://webserver.rilegislature.gov/statutes/title34/34-18/34-18-19.HTM',
      ),
      entry_notice: rule(
        'at least 2 days’ notice',
        'R.I. Gen. Laws § 34-18-26(c)',
        'https://law.justia.com/codes/rhode-island/title-34/chapter-34-18/section-34-18-26/',
      ),
      landlord_notice_period: rule(
        '30 days',
        'R.I. Gen. Laws § 34-18-37(b)',
        'https://webserver.rilegislature.gov/statutes/title34/34-18/34-18-37.HTM',
      ),
      tenant_notice_period: rule(
        '30 days',
        'R.I. Gen. Laws § 34-18-37(b)',
        'https://webserver.rilegislature.gov/statutes/title34/34-18/34-18-37.HTM',
      ),
    },
    depositMonths: {
      months: 1,
      cite: 'R.I. Gen. Laws § 34-18-19',
      url: 'https://webserver.rilegislature.gov/statutes/title34/34-18/34-18-19.HTM',
    },
    disclosures: [
      {
        id: 'fees',
        title: 'Additional fees',
        body: 'Additional fees may apply. They are listed with the rent at the start of this lease.',
        cite: 'R.I. Gen. Laws § 34-18-15(a)',
        url: 'https://webserver.rilegislature.gov/Statutes/TITLE34/34-18/34-18-15.htm',
      },
      {
        id: 'contact-phone',
        title: 'Contact phone',
        body: 'Landlord or its manager can be reached at {{landlord_phone}}.',
        cite: 'R.I. Gen. Laws § 34-18-20',
        url: 'https://law.justia.com/codes/rhode-island/title-34/chapter-34-18/section-34-18-20/',
      },
      {
        id: 'code-violations',
        title: 'Code violations',
        body: 'Before Tenant signs, Landlord will tell Tenant about any outstanding minimum housing code violations in the building.',
        cite: 'R.I. Gen. Laws § 34-18-22.1',
        url: 'https://webserver.rilegislature.gov/Statutes/TITLE34/34-18/34-18-22.1.htm',
      },
    ],
  },
  SC: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'S.C. Code Ann. § 27-40-410(a)',
        'https://law.justia.com/codes/south-carolina/title-27/chapter-40/section-27-40-410/',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'S.C. Code Ann. § 27-40-530',
        'https://www.scstatehouse.gov/code/t27c040.php',
      ),
      landlord_notice_period: rule(
        '30 days',
        'S.C. Code Ann. § 27-40-770(b)',
        'https://www.scstatehouse.gov/code/t27c040.php',
      ),
      tenant_notice_period: rule(
        '30 days',
        'S.C. Code Ann. § 27-40-770(b)',
        'https://www.scstatehouse.gov/code/t27c040.php',
      ),
    },
    disclosures: [
      {
        id: 'deposit-standards',
        title: 'Deposit standards',
        body: 'If Landlord rents more than four adjoining units and sets their deposits by different standards, Landlord will give Tenant a statement of how deposits are calculated before Tenant signs.',
        includeWhen: 'MULTI_UNIT',
        cite: 'S.C. Code Ann. § 27-40-410(c)',
        url: 'https://law.justia.com/codes/south-carolina/title-27/chapter-40/section-27-40-410/',
      },
    ],
  },
  SD: {
    rules: {
      deposit_return_period: rule(
        '21 days',
        'S.D. Codified Laws § 43-32-24',
        'https://sdlegislature.gov/api/Statutes/43-32-24.html',
      ),
      entry_notice: rule(
        'at least 24 hours’ written notice',
        'S.D. Codified Laws § 43-32-32',
        'https://sdlegislature.gov/Statutes/43-32-32',
      ),
      landlord_notice_period: rule(
        '15 days',
        'S.D. Codified Laws §§ 43-8-8, 43-32-15',
        'https://sdlegislature.gov/Statutes/43-8-8',
        '30 days',
      ),
      tenant_notice_period: rule(
        'one month',
        'S.D. Codified Laws §§ 43-8-8, 43-32-15',
        'https://sdlegislature.gov/Statutes/43-8-8',
      ),
    },
    depositMonths: {
      months: 1,
      cite: 'S.D. Codified Laws § 43-32-6.1',
      url: 'https://sdlegislature.gov/Statutes/43-32',
    },
    disclosures: [
      {
        id: 'meth',
        title: 'Methamphetamine',
        body: 'Before Tenant signs, Landlord will tell Tenant if Landlord knows methamphetamine was made in the Premises.',
        cite: 'S.D. Codified Laws § 43-32-30',
        url: 'https://sdlegislature.gov/Statutes/43-32',
      },
    ],
  },
  TN: {
    rules: {
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        '30 days',
        'Tenn. Code Ann. § 66-28-512',
        'https://law.justia.com/codes/tennessee/title-66/chapter-28/part-5/section-66-28-512/',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Tenn. Code Ann. § 66-28-512',
        'https://law.justia.com/codes/tennessee/title-66/chapter-28/part-5/section-66-28-512/',
      ),
    },
    graceDays: {
      days: 5,
      cite: 'Tenn. Code Ann. § 66-28-201',
      url: 'https://law.justia.com/codes/tennessee/title-66/chapter-28/part-2/section-66-28-201/',
    },
    lateFeeCap: {
      percent: 10,
      ofUnpaid: true,
      cite: 'Tenn. Code Ann. § 66-28-201',
      url: 'https://law.justia.com/codes/tennessee/title-66/chapter-28/part-2/section-66-28-201/',
    },
    disclosures: [
      {
        id: 'maintenance-contact',
        title: 'Maintenance contact',
        body: 'Tenant may request maintenance at {{landlord_phone}}, at {{landlord_email}} or through Landlord’s online portal.',
        cite: 'Tenn. Code Ann. § 66-28-302(a)(2)',
        url: 'https://codes.findlaw.com/tn/title-66-property/tn-code-sect-66-28-302/',
      },
      {
        id: 'deposit-account',
        title: 'Deposit account',
        body: 'Landlord will hold the security deposit and any pet deposit in a separate account at {{deposit_institution}}.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Tenn. Code Ann. § 66-28-301',
        url: 'https://law.justia.com/codes/tennessee/title-66/chapter-28/part-3/section-66-28-301/',
      },
    ],
  },
  TX: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Tex. Prop. Code § 92.103',
        'https://law.justia.com/codes/texas/property-code/title-8/chapter-92/subchapter-c/section-92-103',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        'one month',
        'Tex. Prop. Code § 91.001',
        'https://law.justia.com/codes/texas/property-code/title-8/chapter-91/section-91-001/',
      ),
      tenant_notice_period: rule(
        'one month',
        'Tex. Prop. Code § 91.001',
        'https://law.justia.com/codes/texas/property-code/title-8/chapter-91/section-91-001/',
      ),
    },
    graceDays: {
      days: 2,
      cite: 'Tex. Prop. Code § 92.019',
      url: 'https://law.justia.com/codes/texas/property-code/title-8/chapter-92/subchapter-a/section-92-019/',
    },
    lateFeeCap: {
      percent: 10,
      cite: 'Tex. Prop. Code § 92.019',
      url: 'https://law.justia.com/codes/texas/property-code/title-8/chapter-92/subchapter-a/section-92-019/',
    },
    disclosures: [
      {
        id: 'flood',
        title: 'Flood disclosure',
        body: 'Before Tenant signs, Landlord will give Tenant the state’s flood disclosure as a separate document.',
        cite: 'Tex. Prop. Code § 92.0135',
        url: 'https://law.justia.com/codes/texas/property-code/title-8/chapter-92/subchapter-a/section-92-0135/',
      },
      {
        id: 'repair-remedies',
        title: 'Repair remedies',
        body: 'If Landlord does not make certain repairs after notice, Tenant may have the right to end this lease, to have the repair made and deduct its cost from the rent, or to go to court, as sections 92.056 and 92.0561 of the Texas Property Code allow.',
        bold: true,
        cite: 'Tex. Prop. Code § 92.056',
        url: 'https://texas.public.law/statutes/tex._prop._code_section_92.056',
      },
      {
        id: 'towing',
        title: 'Parking and towing rules',
        body: 'Before Tenant signs, Landlord will give Tenant a copy of any parking or towing rules for the property. Those rules are part of this lease.',
        includeWhen: 'MULTI_UNIT',
        cite: 'Tex. Prop. Code § 92.0131',
        url: 'https://codes.findlaw.com/tx/property-code/prop-sect-92-0131/',
      },
    ],
  },
  UT: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Utah Code § 57-17-3',
        'https://le.utah.gov/xcode/Title57/Chapter17/57-17-S3.html',
      ),
      entry_notice: rule(
        'at least 24 hours’ notice',
        'Utah Code § 57-22-4(2)',
        'https://le.utah.gov/xcode/Title57/Chapter22/57-22-S4.html',
      ),
      landlord_notice_period: rule(
        '15 days',
        'Utah Code § 78B-6-802(1)(b)(i)',
        'https://le.utah.gov/xcode/Title78B/Chapter6/C78B-6-S802_2026050620260506.pdf',
        '30 days',
      ),
    },
    lateFeeCap: {
      percent: 10,
      flat: 75,
      take: 'greater',
      cite: 'Utah Code § 57-22-4(5)',
      url: 'https://le.utah.gov/xcode/Title57/Chapter22/57-22-S4.html',
    },
    fees: { returnedPaymentFee: '20' },
    disclosures: [
      {
        id: 'condition',
        title: 'Condition before signing',
        body: 'Before Tenant signs, Landlord will give Tenant a written inventory of the condition of the Premises, a form to record it, or a walkthrough.',
        cite: 'Utah Code § 57-22-4(6)',
        url: 'https://le.utah.gov/xcode/Title57/Chapter22/57-22-S4.html',
      },
      {
        id: 'contact-phone',
        title: 'Contact phone',
        body: 'Landlord or its manager can be reached at {{landlord_phone}}.',
        cite: 'Utah Code § 57-22-4',
        url: 'https://le.utah.gov/xcode/Title57/Chapter22/57-22-S4.html',
      },
    ],
  },
  VT: {
    rules: {
      deposit_return_period: rule(
        '14 days',
        '9 V.S.A. § 4461(c)',
        'https://legislature.vermont.gov/statutes/section/09/137/04461',
      ),
      entry_notice: rule(
        'at least 48 hours’ notice',
        '9 V.S.A. § 4460',
        'https://legislature.vermont.gov/statutes/section/09/137/04460',
      ),
      landlord_notice_period: rule(
        '30 days (60 days once Tenant has lived in the Premises two years)',
        '9 V.S.A. §§ 4467, 4456(d)',
        'https://legislature.vermont.gov/statutes/section/09/137/04467',
      ),
      tenant_notice_period: rule(
        'one month',
        '9 V.S.A. §§ 4467, 4456(d)',
        'https://legislature.vermont.gov/statutes/section/09/137/04467',
      ),
    },
    disclosures: [
      {
        id: 'flood',
        title: 'Flood disclosure',
        body: 'Before Tenant signs, Landlord will give Tenant the state’s flood disclosure form, which says whether any part of the Premises is in a FEMA special flood hazard area.',
        cite: '9 V.S.A. § 4466',
        url: 'https://legislature.vermont.gov/statutes/section/09/137/04466',
      },
    ],
  },
  VA: {
    rules: {
      deposit_return_period: rule(
        '45 days',
        'Va. Code Ann. § 55.1-1226(A)',
        'https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1226/',
      ),
      entry_notice: rule(
        'at least 72 hours’ notice',
        'Va. Code Ann. § 55.1-1229',
        'https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1229/',
      ),
      landlord_notice_period: rule(
        '30 days',
        'Va. Code Ann. § 55.1-1253',
        'https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1253/',
      ),
      tenant_notice_period: rule(
        '30 days',
        'Va. Code Ann. § 55.1-1253',
        'https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1253/',
      ),
      move_in_report_days: rule(
        '5',
        'Va. Code Ann. § 55.1-1214',
        'https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1214/',
      ),
    },
    depositMonths: {
      months: 2,
      cite: 'Va. Code Ann. § 55.1-1226(A)',
      url: 'https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1226/',
    },
    lateFeeCap: {
      percent: 10,
      ofUnpaid: true,
      cite: 'Va. Code Ann. § 55.1-1204',
      url: 'https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1204/',
    },
    disclosures: [
      {
        id: 'charges',
        title: 'Listed charges',
        body: 'No additional security deposit or rent may be charged unless it is listed at the start of this lease or added by a separate addendum after both parties sign. A rent change this lease allows is not additional rent.',
        cite: 'Va. Code Ann. § 55.1-1204.1',
        url: 'https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1204.1/',
      },
      {
        id: 'rights-statement',
        title: 'Tenant rights statement',
        body: 'Landlord will give Tenant the state’s Statement of Tenant Rights and Responsibilities with this lease.',
        cite: 'Va. Code Ann. § 55.1-1204',
        url: 'https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1204/',
      },
      {
        id: 'mold',
        title: 'Mold',
        body: 'The move-in checklist will say whether there is visible mold in readily accessible areas inside the Premises.',
        cite: 'Va. Code Ann. § 55.1-1215',
        url: 'https://law.lis.virginia.gov/vacodefull/title55.1/chapter12/article2/',
      },
    ],
  },
  WA: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Wash. Rev. Code § 59.18.280',
        'https://app.leg.wa.gov/rcw/default.aspx?cite=59.18.280',
      ),
      entry_notice: rule(
        'at least 2 days’ written notice',
        'Wash. Rev. Code § 59.18.150',
        'https://app.leg.wa.gov/rcw/default.aspx?cite=59.18.150',
      ),
      landlord_notice_period: rule(
        'the time the law requires',
        'Wash. Rev. Code §§ 59.18.200, 59.18.650',
        'https://app.leg.wa.gov/rcw/default.aspx?cite=59.18.200',
      ),
      tenant_notice_period: rule(
        '20 days',
        'Wash. Rev. Code §§ 59.18.200, 59.18.650',
        'https://app.leg.wa.gov/rcw/default.aspx?cite=59.18.200',
      ),
    },
    graceDays: {
      days: 5,
      cite: 'Wash. Rev. Code § 59.18.170(2)',
      url: 'https://app.leg.wa.gov/RCW/default.aspx?cite=59.18.170&pdf=true',
    },
    disclosures: [
      {
        id: 'flood',
        title: 'Flood information',
        body: 'The county has information about flood risk and flood hazard areas. Landlord’s insurance does not cover Tenant’s belongings.',
        cite: 'Wash. Rev. Code § 59.18.060(13)',
        url: 'https://app.leg.wa.gov/rcw/default.aspx?cite=59.18.060',
      },
      {
        id: 'fire-safety',
        title: 'Fire safety',
        body: 'Before Tenant moves in, Landlord and Tenant will sign the state’s fire safety notice, which covers Tenant’s smoke alarm duties.',
        cite: 'Wash. Rev. Code § 59.18.060',
        url: 'https://app.leg.wa.gov/rcw/default.aspx?cite=59.18.060',
      },
      {
        id: 'mold',
        title: 'Mold',
        body: 'Landlord will give Tenant the state health department’s information about indoor mold.',
        cite: 'Wash. Rev. Code § 59.18.060',
        url: 'https://app.leg.wa.gov/rcw/default.aspx?cite=59.18.060',
      },
      {
        id: 'condition',
        title: 'Signed checklist',
        body: 'Landlord and Tenant will sign and date the move-in checklist when the tenancy starts.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Wash. Rev. Code § 59.18.260',
        url: 'https://app.leg.wa.gov/rcw/default.aspx?cite=59.18&full=true',
      },
      {
        id: 'deposit-account',
        title: 'Deposit account',
        body: 'Landlord will hold the security deposit and any pet deposit at {{deposit_institution}} and give Tenant a written receipt.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Wash. Rev. Code § 59.18.270',
        url: 'https://app.leg.wa.gov/rcw/default.aspx?cite=59.18&full=true',
      },
    ],
  },
  WV: {
    rules: {
      deposit_return_period: rule(
        '60 days (sooner if the law requires)',
        'W. Va. Code §§ 37-6A-1, 37-6A-2',
        'https://code.wvlegislature.gov/37-6A/',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
      landlord_notice_period: rule(
        'one full month',
        'W. Va. Code § 37-6-5',
        'https://code.wvlegislature.gov/37-6-5/',
      ),
      tenant_notice_period: rule(
        'one full month',
        'W. Va. Code § 37-6-5',
        'https://code.wvlegislature.gov/37-6-5/',
      ),
    },
  },
  WI: {
    rules: {
      deposit_return_period: rule(
        '21 days',
        'Wis. Stat. § 704.28(4); Wis. Admin. Code § ATCP 134.06(2), (4)',
        'https://docs.legis.wisconsin.gov/statutes/statutes/704/28?view=section',
      ),
      entry_notice: rule(
        'at least 12 hours’ notice',
        'Wis. Admin. Code § ATCP 134.09(2)(a)',
        'https://docs.legis.wisconsin.gov/code/admin_code/atcp/090/134/09/2/a/1',
      ),
      landlord_notice_period: rule(
        '28 days',
        'Wis. Stat. § 704.19',
        'https://docs.legis.wisconsin.gov/statutes/statutes/704/19',
      ),
      tenant_notice_period: rule(
        '28 days',
        'Wis. Stat. § 704.19',
        'https://docs.legis.wisconsin.gov/statutes/statutes/704/19',
      ),
      move_in_report_days: rule(
        '7',
        'Wis. Stat. § 704.08; Wis. Admin. Code § ATCP 134.06(1)(a)',
        'https://datcp.wi.gov/Pages/Publications/LT-TenantsRights143.aspx',
      ),
    },
    disclosures: [
      {
        id: 'domestic-abuse',
        title: 'Domestic abuse protections',
        body: 'Landlord will attach the state’s Notice of Domestic Abuse Protections to this lease.',
        cite: 'Wis. Stat. § 704.14',
        url: 'https://docs.legis.wisconsin.gov/statutes/statutes/704/14?view=section',
      },
      {
        id: 'code-violations',
        title: 'Code violations',
        body: 'Before Tenant signs, Landlord will tell Tenant about any uncorrected code violation Landlord knows of that affects the Premises or shared areas and threatens health or safety.',
        cite: 'Wis. Admin. Code § ATCP 134.04(2)',
        url: 'https://docs.legis.wisconsin.gov/code/admin_code/atcp/090/134/04',
      },
      {
        id: 'shared-meters',
        title: 'Shared meters',
        body: 'If a utility Tenant pays for is not separately metered, Landlord will tell Tenant in writing how its cost is divided before Tenant signs.',
        includeWhen: 'MULTI_UNIT',
        cite: 'Wis. Admin. Code § ATCP 134.04(3)',
        url: 'https://docs.legis.wisconsin.gov/code/admin_code/atcp/090/134/04',
      },
      {
        id: 'check-in',
        title: 'Check-in rights',
        body: 'Before paying a deposit, Tenant may ask for a list of the damage charged to the last tenant’s deposit.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Wis. Admin. Code § ATCP 134.06(1)',
        url: 'https://docs.legis.wisconsin.gov/code/admin_code/atcp/090/134/06',
      },
    ],
  },
  WY: {
    rules: {
      deposit_return_period: rule(
        '30 days',
        'Wyo. Stat. Ann. § 1-21-1208',
        'https://law.justia.com/codes/wyoming/title-1/chapter-21/article-12/section-1-21-1208/',
      ),
      entry_notice: { value: 'at least 24 hours’ notice' },
    },
    disclosures: [
      {
        id: 'deposit-refund',
        title: 'Deposit refund',
        body: 'The whole security deposit is refundable, less the deductions this lease allows.',
        includeWhen: 'SECURITY_DEPOSIT',
        cite: 'Wyo. Stat. Ann. § 1-21-1207',
        url: 'https://www.tetoncountywy.gov/1627/Security-Deposits',
      },
    ],
  },
};
