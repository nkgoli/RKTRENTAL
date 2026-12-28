'use client';

import { deleteRepairAction, loadRepairRemovalAction } from '@/app/(manager)/maintenance/actions';
import { DeleteRow } from '@/components/look/DeleteRow';

/** At the end of its page: takes away a repair that was entered by mistake, or says why it stays. */
export function DeleteRepair({
  id,
  cancelled,
  leave,
}: {
  id: string;
  cancelled: boolean;
  /** Where it was is no page any more. */
  leave: () => void;
}) {
  return (
    <DeleteRow
      noun="repair"
      title="Delete this repair?"
      find={() => loadRepairRemovalAction(id)}
      erase={(named) => deleteRepairAction(id, named)}
      kept={({ kept }) =>
        kept
          ? {
              title: 'This repair can’t be deleted',
              description: `${kept}, so it stays on record.${cancelled ? '' : ' Set its status to Cancelled instead.'}`,
            }
          : null
      }
      leave={leave}
    />
  );
}
