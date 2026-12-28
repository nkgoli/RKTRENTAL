export type ApplicationStatus =
  'SUBMITTED' | 'SCREENING' | 'REVIEW' | 'APPROVED' | 'DECLINED' | 'WITHDRAWN';
export type ReportStatus = 'pending' | 'complete' | 'failed';
/** Nobody has decided on them. */
export const OPEN: ApplicationStatus[] = ['SUBMITTED', 'SCREENING', 'REVIEW'];
/** They don't get the home, or don't want it any more. */
export const OUT: ApplicationStatus[] = ['DECLINED', 'WITHDRAWN'];

export type ConsentRecord = {
  consentedAt: Date;
  consentVersion: string;
  revokedAt: Date | null;
};

/** In the place of a provider: a report the manager got elsewhere and wrote down. */
export const OUTSIDE = 'outside';
export const OUTSIDE_LABEL = 'Outside the app';

/** What comes next. Only a manager takes a decision back (lib/applications/change.ts). */
const applicationTransitions: Record<ApplicationStatus, readonly ApplicationStatus[]> = {
  SUBMITTED: ['SCREENING', 'DECLINED', 'WITHDRAWN'],
  SCREENING: ['REVIEW', 'DECLINED', 'WITHDRAWN'],
  REVIEW: ['SCREENING', 'APPROVED', 'DECLINED', 'WITHDRAWN'],
  APPROVED: ['WITHDRAWN'],
  DECLINED: [],
  WITHDRAWN: [],
};

export function hasCurrentConsent(
  consent: ConsentRecord | null | undefined,
  now = new Date(),
): consent is ConsentRecord {
  return Boolean(
    consent &&
      consent.consentVersion.trim() &&
      Number.isFinite(consent.consentedAt.getTime()) &&
      consent.consentedAt.getTime() <= now.getTime() &&
      !consent.revokedAt,
  );
}

export function requireCurrentConsent(
  consent: ConsentRecord | null | undefined,
  now = new Date(),
): asserts consent is ConsentRecord {
  if (!hasCurrentConsent(consent, now)) throw new Error('Current applicant consent required');
}

export function canTransitionApplication(
  from: ApplicationStatus,
  to: ApplicationStatus,
): boolean {
  return from === to || applicationTransitions[from].includes(to);
}

export function requireApplicationTransition(
  from: ApplicationStatus,
  to: ApplicationStatus,
): void {
  if (!canTransitionApplication(from, to)) {
    throw new Error(`Invalid application status transition: ${from} to ${to}`);
  }
}

export function applicationStatusForReport(
  current: ApplicationStatus,
  report: ReportStatus,
): ApplicationStatus {
  if (!OPEN.includes(current)) return current;
  if (report === 'pending') return 'SCREENING';
  return 'REVIEW';
}

/** Where somebody stands whom nobody has decided on, by their latest report. */
export const undecidedStatus = (report?: { status: string }): ApplicationStatus =>
  report ? applicationStatusForReport('SUBMITTED', report.status as ReportStatus) : 'SUBMITTED';
