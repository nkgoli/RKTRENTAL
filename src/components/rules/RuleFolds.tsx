'use client';

import { ruleAnchor, sinceText, type RuleText } from '@/lib/rules/core';
import { useToday } from '../look/day';
import { Fold } from '../look/Fold';
import { RuleWords } from './RuleWords';

/** House rules to read, each a row that opens. An email about one leads to it. */
export function RuleFolds({
  rules,
  today: server,
}: {
  rules: readonly RuleText[];
  /** Where the server is. */
  today: string;
}) {
  const today = useToday(server);
  return rules.map((rule) => (
    <Fold
      key={rule.id}
      id={ruleAnchor(rule.id)}
      name={rule.title}
      says={sinceText(rule.startsOn, today)}
    >
      <RuleWords {...rule} />
    </Fold>
  ));
}
