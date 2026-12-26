'use client';

import { useState } from 'react';
import look from '@/components/look/look.module.css';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

/** Asks once more: adding it again takes longer than removing it. */
export function RemoveMethod({ id, name }: { id: string; name: string }) {
  const [asking, setAsking] = useState(false);
  const form = `remove-${id}`;
  return (
    <>
      <button
        type="button"
        className={look.text}
        aria-label={`Remove ${name}`}
        onClick={() => setAsking(true)}
      >
        Remove
      </button>
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title="Remove this payment method?"
        size="sm"
        footer={
          <>
            <Button data-autofocus onClick={() => setAsking(false)}>
              Keep
            </Button>
            <Button type="submit" form={form} variant="danger">
              Remove
            </Button>
          </>
        }
      >
        <form id={form} method="post" action="/pay/methods/remove">
          <input type="hidden" name="method" value={id} />
          {name}
        </form>
      </Dialog>
    </>
  );
}
