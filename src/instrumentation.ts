/** Next.js calls this once when a server starts. */
export async function register() {
  // It is also built for the edge runtime, which leaves out only what stands inside this check.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    if (process.env.NEXT_PHASE === 'phase-production-build') return;
    const { startDailyNotices } = await import('@/lib/notifications/daily');
    startDailyNotices();
  }
}
