import { EmptyState } from '@/components/RouteStates';

export default function NotFound() {
  return (
    <EmptyState scene="lost" title="Page not found" action="Back to dashboard" href="/dashboard" />
  );
}
