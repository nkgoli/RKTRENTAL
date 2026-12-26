import type { Area } from '@/lib/auth/areas';

/** Whoever runs the company. */
export const manager = (organizationId: string) => ({ organizationId, role: 'MANAGER' as const });

/** Somebody on the team with only these areas. */
export const helper = (organizationId: string, ...areas: Area[]) => ({
  organizationId,
  role: 'HELPER' as const,
  areas,
});
