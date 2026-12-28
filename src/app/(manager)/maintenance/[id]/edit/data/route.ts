import { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requireArea } from '@/lib/auth/access';
import { changeRepair } from '@/lib/maintenance/change';
import { serializeMaintenanceEditor } from '@/lib/maintenance/editor';
import { repairWritten } from '@/lib/maintenance/news';
import {
  addRequestComment,
  addRequestPhoto,
  getMaintenanceEditor,
} from '@/lib/maintenance/service';
import { repairChanged } from '@/lib/notifications/repair-news';
import { answer, refreshLists, refusal } from '../../../answers';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireArea('REPAIRS');
  const { id } = await params;
  const form = await request.formData();
  const value = (name: string) => String(form.get(name) ?? '').trim();
  /** What the form doesn't show stays as it is. */
  const shown = (name: string) => (form.has(name) ? value(name) : undefined);
  const properties: string[] = [];
  let message: string;
  try {
    switch (value('operation')) {
      case 'save': {
        const { propertyIds } = await changeRepair(session, id, {
          title: value('title'),
          description: value('description'),
          priority: value('priority'),
          status: value('status'),
          place: shown('place'),
          vendor: shown('vendor'),
          bookedFor: shown('bookedFor'),
          finishedOn: shown('finishedOn'),
          tenantId: shown('tenantId'),
          reportedOn: shown('reportedOn'),
          updatedAt: value('updatedAt'),
        });
        repairChanged(session, id);
        properties.push(...propertyIds);
        message = 'Repair saved.';
        break;
      }
      case 'comment':
        await addRequestComment(session, id, value('comment'));
        repairWritten(session, id);
        message = 'Comment added.';
        break;
      case 'photo': {
        const photo = form.get('photo');
        if (!(photo instanceof File) || !photo.size)
          return answer({ error: 'Choose a photo before uploading.' });
        await addRequestPhoto(session, id, photo);
        message = 'Photo uploaded.';
        break;
      }
      default:
        return answer({ error: 'Choose a supported action.' });
    }
    const saved = await getMaintenanceEditor(session.organizationId, id);
    if (saved) properties.push(saved.propertyId);
    refreshLists(properties);
    revalidatePath(`/maintenance/${id}/edit`);
    return answer({
      message,
      request: saved ? serializeMaintenanceEditor(saved, session) : undefined,
    });
  } catch (error) {
    return refusal(
      error,
      'The action could not be completed. Your input is still here. Try again.',
    );
  }
}
