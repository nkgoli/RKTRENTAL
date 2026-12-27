'use server';

import type { Answer } from '@/components/look/act';
import { requireArea } from '@/lib/auth/access';
import { sessionChannel } from '@/lib/mail/channel';
import type { LeaseRules, RulePage } from '@/lib/rules/core';
import { loadLeaseRules, loadRules } from '@/lib/rules/load';
import { ruleSaved } from '@/lib/rules/news';
import { putBackRule, removeRule, RuleError, tellRule } from '@/lib/rules/store';

const failed = (error: unknown): Answer => {
  if (error instanceof RuleError) return { message: error.message };
  console.error('A house rule could not be changed', error);
  return { message: 'That could not be done. Try again.' };
};

export async function loadRulesAction(): Promise<RulePage> {
  const session = await requireArea('LEASING');
  const { mode } = await sessionChannel(session);
  return loadRules(session.organizationId, { email: mode !== 'off' });
}

export async function loadLeaseRulesAction(leaseId: string): Promise<LeaseRules | null> {
  const session = await requireArea('LEASING');
  const { mode } = await sessionChannel(session);
  return loadLeaseRules(session.organizationId, leaseId, { email: mode !== 'off' });
}

export async function removeRuleAction(id: string, tell: boolean): Promise<Answer> {
  const session = await requireArea('LEASING');
  try {
    const { mode } = await sessionChannel(session);
    const { told } = await removeRule(session, id, { tell: tell && mode !== 'off' });
    if (told) ruleSaved(session, id);
    return { saved: true };
  } catch (error) {
    return failed(error);
  }
}

export async function putBackRuleAction(id: string): Promise<Answer> {
  const session = await requireArea('LEASING');
  try {
    const { mode } = await sessionChannel(session);
    const { told } = await putBackRule(session, id, { live: mode !== 'sandbox' });
    if (told) ruleSaved(session, id);
    return { saved: true };
  } catch (error) {
    return failed(error);
  }
}

/** Emails it to everybody who doesn't know yet what it says. */
export async function tellRuleAction(id: string): Promise<Answer> {
  const session = await requireArea('LEASING');
  try {
    const { mode } = await sessionChannel(session);
    if (mode === 'off') return { message: 'Set up email first.' };
    await tellRule(session, id);
    ruleSaved(session, id);
    return { saved: true };
  } catch (error) {
    return failed(error);
  }
}
