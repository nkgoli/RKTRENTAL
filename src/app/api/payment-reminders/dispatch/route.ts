import { reminderApi, reminders, parseBody, dispatchInput } from '@/lib/notifications/reminder-api';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  return reminderApi(async (actor) => {
    const { previewId, idempotencyKey, again } = await parseBody(request, dispatchInput);
    return reminders.dispatch(actor, previewId, idempotencyKey, again);
  });
}
