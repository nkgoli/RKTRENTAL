'use client';

import { useToast } from '@/components/ui';
import { copyText } from '@/components/ui/copy';

/** Opened in this browser, the link would sign its reader in instead of the manager. */
export function CopyMailLink({ link }: { link: string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={async () => {
        if (await copyText(link))
          toast.success('Link copied. Open it in a private window to stay signed in here.');
        else toast.error('The link could not be copied.');
      }}
    >
      Copy link
    </button>
  );
}
