import { NextRequest } from 'next/server';
import { requireArea } from '@/lib/auth/access';
import { maintenanceReturn } from '@/lib/maintenance/navigation';
import { addRequestPhoto, createRequestAsManager } from '@/lib/maintenance/service';
import { parseWhere } from '@/lib/maintenance/where';
import { repairChanged } from '@/lib/notifications/repair-news';
import { answer, refreshLists, refusal } from '../answers';

/** Writes down a repair, with everything the form asks for. */
export async function POST(request: NextRequest) {
  const session = await requireArea('REPAIRS');
  const form = await request.formData();
  const value = (name: string) => String(form.get(name) ?? '').trim();
  try {
    const { id, status, propertyId } = await createRequestAsManager(session, {
      at: parseWhere(value('place')),
      title: value('title'),
      description: value('description'),
      priority: value('priority') || undefined,
      tenantId: value('tenantId') || null,
      reportedOn: form.has('reportedOn') ? value('reportedOn') : undefined,
      vendor: value('vendor'),
    });
    // Somebody is on it already.
    if (status !== 'NEW') repairChanged(session, id);
    let message = 'Repair recorded.';
    const photo = form.get('photo');
    if (photo instanceof File && photo.size)
      try {
        await addRequestPhoto(session, id, photo);
      } catch (error) {
        console.error('A photo of a repair could not be kept', error);
        message =
          'Repair recorded, but the photo could not be uploaded. Open the repair to add it again.';
      }
    refreshLists([propertyId]);
    const [back] = maintenanceReturn(value('returnTo')).split('#');
    return answer({ message, requestId: id, requestHref: `${back}#request-${id}` });
  } catch (error) {
    return refusal(error, 'The repair could not be saved. Your changes are still here. Try again.');
  }
}
