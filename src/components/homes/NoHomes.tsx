import { mayOpen, type Member } from '@/lib/auth/areas';
import { EmptyState } from '../RouteStates';

/** Where the homes would be. Only whoever runs the company adds them. */
export function NoHomes({ who }: { who: Member }) {
  return (
    <EmptyState
      headingLevel={1}
      title="No homes yet"
      {...(mayOpen(who, '/properties/new') && {
        action: 'Add a home',
        href: '/properties/new',
        variant: 'primary',
      })}
    />
  );
}
