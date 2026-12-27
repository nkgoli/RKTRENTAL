import { leaseProblems } from '@/lib/leases/service';

/** What an action that changes a lease answers. */
export type Saved = { saved: true } | ReturnType<typeof leaseProblems>;

export async function change(run: () => Promise<void>): Promise<Saved> {
  try {
    await run();
    return { saved: true };
  } catch (error) {
    return leaseProblems(error);
  }
}
