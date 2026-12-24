import { EmptyState } from '@/components/RouteStates';

export default function NotFound() {
  return <EmptyState title="Page not found" action="Back to Today" href="/dashboard" />;
}
