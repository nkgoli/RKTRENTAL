'use client';

import { useSearchParams } from 'next/navigation';

const WORDS = {
  tenant: "That page is for property managers. You're signed in as a tenant.",
  manager: "That page is for tenants. You're signed in as a property manager.",
  helper: 'You don’t have access to that page.',
};

export function RoleNotice({ role }: { role: keyof typeof WORDS }) {
  if (useSearchParams().get('notice') !== 'role') return null;
  return (
    <div className="alert row between" role="status">
      <p>{WORDS[role]}</p>
      <button
        type="button"
        className="btn btn-ghost"
        aria-label="Dismiss account notice"
        onClick={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('notice');
          window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
        }}
      >
        Dismiss
      </button>
    </div>
  );
}
