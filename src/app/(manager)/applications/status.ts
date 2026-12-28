import type { ApplicationStatus } from '@/lib/screening/policy';
import type { BadgeTone } from '@/components/ui/Badge';

export const applicationStatusLabels: Record<ApplicationStatus, string> = {
  SUBMITTED: 'Awaiting consent',
  SCREENING: 'Screening',
  REVIEW: 'Ready',
  APPROVED: 'Approved',
  DECLINED: 'Declined',
  WITHDRAWN: 'Withdrawn',
};
export function applicationStatusTone(status: ApplicationStatus): BadgeTone {
  return {
    SUBMITTED: 'neutral',
    SCREENING: 'warning',
    REVIEW: 'success',
    APPROVED: 'success',
    DECLINED: 'danger',
    WITHDRAWN: 'neutral',
  }[status] as BadgeTone;
}
