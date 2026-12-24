export const STATE_NAMES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas',
  KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts',
  MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
} as const;

export type StateCode = keyof typeof STATE_NAMES;
export const STATE_CODES = Object.keys(STATE_NAMES) as StateCode[];

/** The name under a state's plate, where there is room for one line. */
export const plateName = (code: StateCode) => (code === 'DC' ? 'Washington, DC' : STATE_NAMES[code]);

const byName = new Map(STATE_CODES.map((code) => [STATE_NAMES[code].toLowerCase(), code]));

/** "TX" for "tx", " Texas " or "TX"; null for anything that is not a US state or DC. */
export function stateCode(value: string | null | undefined): StateCode | null {
  const text = (value ?? '').trim();
  const code = text.toUpperCase();
  if (Object.hasOwn(STATE_NAMES, code)) return code as StateCode;
  return byName.get(text.toLowerCase()) ?? null;
}

export const stateName = (value: string | null | undefined): string => {
  const code = stateCode(value);
  return code ? STATE_NAMES[code] : '';
};
