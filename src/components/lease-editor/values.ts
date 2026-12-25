import { useState } from 'react';
import type { Agreement } from '@/lib/lease-create/agreement';
import { LOCAL_RULE_KEYS, fieldLabel, fieldsIn, isLeaseField } from '@/lib/lease-create/fields';
import { stateLaw, type LocalField } from '@/lib/lease-create/state-leases';
import type { WizardDraft } from '@/lib/lease-create/types';
import { VALUE_SOURCES, typedValue } from '@/lib/lease-create/value-sources';

/** What a value's box needs: the value this lease has, over the one its template starts with. */
export function valueInput(draft: WizardDraft, key: string) {
  const usual = draft.template?.values?.[key]?.trim() ?? '';
  return {
    name: key,
    label: fieldLabel(key, draft.template?.labels),
    value: isLeaseField(key) ? typedValue(draft, key) : (draft.placeholderValues[key] ?? usual),
    money: VALUE_SOURCES[key]?.money,
    placeholder: usual,
    state: draft.propertyState,
    rule: stateLaw(draft.propertyState)?.rules[key as LocalField],
  };
}

/** The values that come with the wording, in the order the lease uses them; local rules apart. */
function wordingValues(agreement: Agreement | null) {
  const used = new Set(
    agreement?.terms
      .filter((term) => term.included)
      .flatMap((term) => fieldsIn(term.source))
      .filter((key) => !isLeaseField(key)),
  );
  return {
    local: LOCAL_RULE_KEYS.filter((key) => used.has(key)),
    other: [...used].filter((key) => !LOCAL_RULE_KEYS.includes(key)),
  };
}

/** What was blank when it came in stays on top of the list while it is filled in. */
export function useValues(agreement: Agreement | null, templateId?: string) {
  const { local, other } = wordingValues(agreement);
  const blanks = agreement?.blanks ?? [];
  const keys = [...local, ...other];
  const [seen, setSeen] = useState({
    templateId,
    asked: [] as string[],
    kept: [] as string[],
  });
  const from = seen.templateId === templateId ? seen : { templateId, asked: [], kept: [] };
  const known = new Set<string>([...from.asked, ...from.kept]);
  const fresh = keys.filter((key) => !known.has(key));
  if (fresh.length || from !== seen)
    setSeen({
      templateId,
      asked: [...from.asked, ...fresh.filter((key) => blanks.includes(key))],
      kept: [...from.kept, ...fresh.filter((key) => !blanks.includes(key))],
    });
  const rest = (list: string[]) => list.filter((key) => !seen.asked.includes(key));
  return {
    asked: keys.filter((key) => seen.asked.includes(key)),
    local: rest(local),
    other: rest(other),
  };
}
