# State leases

Every state and the District of Columbia has its own lease. It is the standard lease with that
state's deadlines, limits and required notices filled in.

- Rules: `src/lib/lease-create/state-law.ts`, one entry per state, each rule with its citation and
  link. The editor shows the link next to the value.
- A rule that could not be traced to the law is left out. The lease then keeps wording that defers
  to the law, such as "the time the law requires".
- `LAW_CHECKED` in `state-leases.ts` is the date people see. Change it only after checking again.

These leases are a starting point, not legal advice. Have a local attorney review one before use.

## How far the rules were checked (December 2026)

| Check                                                                         | States                                                                                                        |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Linked source, and a second comparison with an older official text of the law | AL AK AR CO CT DE FL GA HI IA IL IN KS LA ME MN MO NC NJ NM NV OH OR SC SD TN TX WI WV WY, California in part |
| Linked source only                                                            | AZ DC ID KY MA MD MI MS MT ND NE NH NY OK PA RI UT VA VT WA                                                   |

Not settled:

- California's optional "Exemption from rent limits" was taken from secondary sources and not
  compared with the official text of Civil Code § 1946.2.
- Connecticut's flood notice is left out, Mississippi's required notices were not researched, and
  sources disagreed about Arkansas.
- The Kentucky and Tennessee landlord-tenant acts apply only in some places.
- Fees are starting amounts, not each state's limits. Late fees are checked against the limit where
  a state sets one, in the lease and again when one is charged. In Colorado, Connecticut, Hawaii,
  Maryland, Minnesota, Tennessee and Virginia the limit is a share of the rent that is missing
  (`ofUnpaid` in `src/lib/lease-create/state-law.ts`), elsewhere of the whole rent.

## General wording kept

| Value                                                       | States                                          |
| ----------------------------------------------------------- | ----------------------------------------------- |
| Deposit deadline                                            | KY TN                                           |
| Entry: "at least 24 hours’ notice", no statewide rule found | AR CO GA ID IL LA MI MO MS NC NY PA TN TX WV WY |
| Landlord's notice: "the time the law requires"              | DC WA                                           |
| Landlord's notice: 30 days                                  | WY                                              |
| Tenant's notice: 30 days                                    | CT IL IN NJ NV PA UT WY                         |

## Changes to come

- Virginia, Va. Code § 55.1-1204: July 1, 2027
- Washington, notice to end a lease: January 1, 2028
