/** What became of an email, for the people who sent it. Safe in the browser. */
export type MailStatus = {
  /** 'kept' in a sandbox, which sends nothing. 'unsure' when the mail server gave no answer. */
  state: 'sent' | 'kept' | 'failed' | 'unsure';
  at: string;
  /** The email, to look at where it was kept. */
  id: string;
  /** Why it failed, where that is known. */
  problem?: string;
};

/** What became of an invite, or why there was none. */
export type InviteResult = { mail?: MailStatus; message?: string };

const STATES: Record<string, MailStatus['state']> = {
  RECORDED: 'kept',
  ACCEPTED: 'sent',
  FAILED: 'failed',
};

const PROBLEMS: Record<string, string> = {
  INVALID_ADDRESS: 'The address isn’t valid.',
  SMTP_RECIPIENT: 'The mail server refused the address.',
  SMTP_SENDER: 'The mail server refused the sender.',
  SMTP_SIGN_IN: 'The mail server refused the user name or password.',
  SMTP_SECURITY: 'The mail server has no valid certificate.',
  SMTP_UNREACHABLE: 'The mail server can’t be reached.',
};

/** Why an email failed, where that is known. */
export const whyFailed = (errorCode?: string | null): string | undefined =>
  PROBLEMS[errorCode ?? ''];

/** The address is at fault: another try, or the next email, has nothing to do with it. */
export const ADDRESS_FAULTS = ['INVALID_ADDRESS', 'SMTP_RECIPIENT', 'SMTP_REJECTED'];
/** The mail server, or how it is set up, is at fault: the next email would fail as well. */
export const SERVER_FAULTS = ['SMTP_SIGN_IN', 'SMTP_SECURITY', 'SMTP_UNREACHABLE', 'SMTP_SENDER'];

export function mailStatus(row: {
  id: string;
  status: string;
  sentAt: Date;
  errorCode?: string | null;
}): MailStatus {
  // One still on its way after its request ended was never confirmed.
  const state = STATES[row.status] ?? 'unsure';
  const problem = state === 'failed' ? whyFailed(row.errorCode) : undefined;
  return { state, at: row.sentAt.toISOString(), id: row.id, ...(problem ? { problem } : {}) };
}

/** What went wrong with an email to somebody, for whoever sent it. Null when nothing did. */
export function mailProblem(mail: MailStatus | null, name: string): string | null {
  if (!mail || mail.state === 'failed')
    return [`The email to ${name} failed.`, mail?.problem].filter(Boolean).join(' ');
  return mail.state === 'unsure' ? `The email to ${name} may not have arrived.` : null;
}
