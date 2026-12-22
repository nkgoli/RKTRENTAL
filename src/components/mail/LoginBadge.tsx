import { Badge } from '@/components/ui/Badge';
import type { Login } from '@/lib/auth/accounts';

const BADGES = {
  none: { tone: 'neutral', label: 'No login' },
  invited: { tone: 'info', label: 'Invited' },
  expired: { tone: 'warning', label: 'Invite expired' },
  active: { tone: 'success', label: 'Active' },
} as const;

/** How far somebody is on the way to signing in. */
export function LoginBadge({ login }: { login: Pick<Login, 'state' | 'expired'> }) {
  const { tone, label } =
    BADGES[login.state === 'invited' && login.expired ? 'expired' : login.state];
  return <Badge tone={tone}>{label}</Badge>;
}
