import type { ReactNode } from 'react';

const paths = {
  back: <path d="M19 12H5M12 19l-7-7 7-7" />,
  next: <path d="M5 12h14M13 6l6 6-6 6" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  chevron: <path d="M6 9l6 6 6-6" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  doc: <path d="M14 3H6v18h12V7zM14 3v4h4M9 12h6M9 16h4" />,
  alert: (
    <path d="M12 8v5M12 16.5v.5M10.3 3.9 2.5 17.5A2 2 0 0 0 4.2 20.5h15.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  undo: <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  redo: <path d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />,
  history: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3 9" />
      <path d="M3 4v5h5M12 7.5V12l3 2" />
    </>
  ),
  grip: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" />,
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  sliders: <path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4.5v5M6 14.5v5" />,
  external: (
    <path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4" />
  ),
  field: (
    <path d="M8 5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2M16 5h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2M9 12h6" />
  ),
  calendar: (
    <path d="M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM4 10h16M8 3v4M16 3v4" />
  ),
  cash: (
    <>
      <circle cx="12" cy="12" r="8.500" />
      <path d="M14.500 9.200c-.5-.8-1.400-1.200-2.500-1.200-1.400 0-2.500.7-2.500 1.900 0 2.800 5.200 1.300 5.200 4.200 0 1.200-1.200 1.900-2.700 1.900-1.200 0-2.200-.5-2.700-1.400M12 6.500V8M12 16v1.500" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8" r="3.200" />
      <path d="M3 20v-1.500A5.500 5.500 0 0 1 8.500 13h1a5.500 5.500 0 0 1 5.500 5.500V20M16 5.200a3.200 3.200 0 0 1 0 5.600M18 13.800a5.500 5.500 0 0 1 3 4.700V20" />
    </>
  ),
  home: <path d="M4 11.500 12 4l8 7.500M6 10v10h12V10M10 20v-5.500h4V20" />,
  flag: <path d="M6 21V4M6 5h11l-2.500 4L17 13H6" />,
  pen: (
    <path d="M4 20l1-4.500L16.500 4a1.800 1.800 0 0 1 2.600 0l.9.900a1.800 1.800 0 0 1 0 2.600L8.500 19 4 20ZM14 6.500l3.500 3.500" />
  ),
  bolt: <path d="M13 3 5 13.500h6L10 21l8-10.500h-6L13 3Z" />,
  flame: (
    <path d="M12 21a6 6 0 0 1-6-6c0-4 4-5.500 4.500-11 3.500 1.500 7.500 6 7.500 11a6 6 0 0 1-6 6ZM12 21a2.600 2.600 0 0 1-2.500-2.800c0-1.700 1.500-2.500 2.500-4.200 1 1.700 2.500 2.500 2.500 4.200A2.600 2.600 0 0 1 12 21Z" />
  ),
  drop: (
    <path d="M12 3.500c3.500 4.300 6 7.300 6 10.700a6 6 0 0 1-12 0c0-3.400 2.500-6.400 6-10.700ZM9 14.500a3 3 0 0 0 3 3" />
  ),
  lock: (
    <path d="M7 11h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM8.500 11V8a3.500 3.500 0 0 1 7 0v3M12 14.500v2" />
  ),
  receipt: <path d="M6 3.500h12V20l-3-2-3 2-3-2-3 2ZM9 8h6M9 12h6" />,
  send: <path d="M20 4 3.500 10.500l6.500 3 3 6.500L20 4ZM10 13.500 20 4" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6.500 7l.8 13h9.400l.8-13M10 11v5.500M14 11v5.500" />,
  wifi: (
    <path d="M3 9.500a13 13 0 0 1 18 0M6.500 13a8 8 0 0 1 11 0M9.800 16.300a3.400 3.400 0 0 1 4.400 0M12 19.500h.01" />
  ),
} satisfies Record<string, ReactNode>;

export type GlyphName = keyof typeof paths;

/** Decorative stroked glyph; the control it sits in carries the accessible name. */
export function Glyph({ name, className }: { name: GlyphName; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}
