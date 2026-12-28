import { mayOpen, type Member } from '@/lib/auth/areas';
import { EmptyState } from '../RouteStates';

/** Where to find what was put away. */
export const ARCHIVED = { action: 'Archived', href: '/properties/archived' };

/** Where the homes would be. Only whoever runs the company adds them. */
export function NoHomes({ who, archived = 0 }: { who: Member; archived?: number }) {
  return (
    <EmptyState
      headingLevel={1}
      title={archived ? 'No homes' : 'No homes yet'}
      {...(mayOpen(who, '/properties/new') && {
        action: 'Add a home',
        href: '/properties/new',
        variant: 'primary',
        also: archived ? ARCHIVED : undefined,
      })}
    />
  );
}
