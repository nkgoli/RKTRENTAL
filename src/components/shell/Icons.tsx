import type { ReactNode } from 'react';

/** Lines of one weight in a 24-unit square. The mark brings its own colours. */
const drawings = {
  // Places
  today: (
    <>
      <rect x="4" y="5.5" width="16" height="15" rx="3" />
      <path d="M8 3v4M16 3v4M8.5 13.5l2.5 2.5 4.5-4.5" />
    </>
  ),
  homes: (
    <path d="M5 20.5V5.5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v15M3 20.5h18M9.5 8h.01M14.5 8h.01M9.5 12h.01M14.5 12h.01M10 20.5V16h4v4.5" />
  ),
  money: (
    <>
      <rect x="3.5" y="6" width="17" height="12.5" rx="2.5" />
      <circle cx="12" cy="12.2" r="2.6" />
      <path d="M7 9.5h.01M17 15h.01" />
    </>
  ),
  leasing: (
    <>
      <circle cx="8" cy="15.5" r="4.3" />
      <path d="M11.2 12.5L19.5 4.2M16 7.7l3 3" />
    </>
  ),
  // Things
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c.8-3.8 3.5-5.5 7-5.5s6.2 1.7 7 5.5" />
    </>
  ),
  company: (
    <>
      <rect x="3" y="7.5" width="18" height="12.5" rx="2.5" />
      <path d="M8.5 7.5V6a2.5 2.5 0 0 1 2.5-2.5h2A2.5 2.5 0 0 1 15.5 6v1.5M3 13h18" />
    </>
  ),
  tenants: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 21v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 5" />
    </>
  ),
  clip: (
    <path d="M20.5 11.2l-8.7 8.7a5.6 5.6 0 0 1-7.9-7.9l8.7-8.7a3.7 3.7 0 0 1 5.3 5.3l-8.7 8.7a1.9 1.9 0 0 1-2.7-2.7l8-8" />
  ),
  file: <path d="M13.5 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9zM13.5 3.5V9H19" />,
  fix: (
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
  ),
  phone: (
    <path d="M21.5 16.9v2.8a1.9 1.9 0 0 1-2 1.9 18.6 18.6 0 0 1-8.1-2.9 18.3 18.3 0 0 1-5.7-5.6A18.6 18.6 0 0 1 2.8 5a1.9 1.9 0 0 1 1.9-2h2.8a1.9 1.9 0 0 1 1.9 1.6c.1.9.3 1.8.6 2.6a1.9 1.9 0 0 1-.4 2L8.4 10.4a15 15 0 0 0 5.6 5.6l1.2-1.2a1.9 1.9 0 0 1 2-.4c.9.3 1.7.5 2.6.6a1.9 1.9 0 0 1 1.7 1.9z" />
  ),
  mail: <path d="M20.5 15a2 2 0 0 1-2 2H8l-4.5 4V5.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z" />,
  letter: (
    <path d="M5 5.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM3.5 7l8.5 6.5L20.5 7" />
  ),
  camera: (
    <>
      <path d="M20.5 18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V9.5a2 2 0 0 1 2-2H8l1.5-2.5h5L16 7.5h2.5a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13.5" r="3.2" />
    </>
  ),
  bell: <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" />,
  plug: <path d="M8 3v5M16 3v5M5 8h14v4a7 7 0 0 1-14 0zM12 19v3" />,
  card: (
    <path d="M4.5 5.5h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM2.5 10h19M6.5 14.5h4" />
  ),
  bank: (
    <path d="M4 9.5L12 4l8 5.5zM6.5 9.5V17M10.2 9.5V17M13.8 9.5V17M17.5 9.5V17M4 20h16M5 17h14" />
  ),
  chart: <path d="M4 21V12M10 21V7M16 21V3M2 21h20" />,
  trend: <path d="M3 18l6-7 4 3 8-9M15 5h6v6M3 22h18" />,
  form: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4V2h6v2M8 13l3 3 5-6" />
    </>
  ),
  tag: (
    <path d="M3.5 11.3V5a1.5 1.5 0 0 1 1.5-1.5h6.3a2 2 0 0 1 1.4.6l7.7 7.7a2 2 0 0 1 0 2.8l-5.8 5.8a2 2 0 0 1-2.8 0l-7.7-7.7a2 2 0 0 1-.6-1.4zM8 8h.01" />
  ),
  home: <path d="M3 11l9-7 9 7M5 9.5V20h5v-6h4v6h5V9.5" />,
  // What goes wrong in a home
  water: <path d="M12 3.5c3.4 3.9 5.8 7 5.8 10.2a5.8 5.8 0 0 1-11.6 0C6.2 10.5 8.6 7.4 12 3.5z" />,
  heat: (
    <>
      <path d="M14 14.2V6a2.5 2.5 0 0 0-5 0v8.2a4.3 4.3 0 1 0 5 0z" />
      <path d="M11.5 9v8.5M17.5 6H20M17.5 10H20" />
    </>
  ),
  power: <path d="M13 3L5.5 13.5H12L11 21l7.5-10.5H12z" />,
  machine: (
    <>
      <rect x="4.5" y="3.5" width="15" height="17" rx="2.5" />
      <circle cx="12" cy="13.5" r="4" />
      <path d="M8 7h.01M11 7h.01" />
    </>
  ),
  door: (
    <path d="M6 20.5V5a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 18 5v15.5M3.5 20.5h17M14.5 12.5h.01" />
  ),
  // Controls
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  way: <path d="M4 12h15M13 6l6 6-6 6" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1.2" fill="currentColor" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
      <circle cx="19" cy="12" r="1.2" fill="currentColor" />
    </>
  ),
  left: <path d="M14.5 5.5L8 12l6.5 6.5" />,
  right: <path d="M9.5 5.5L16 12l-6.5 6.5" />,
  grip: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" />,
  list: <path d="M8.5 6.5H20M8.5 12H20M8.5 17.5H20M4 6.5h.01M4 12h.01M4 17.5h.01" />,
  map: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </>
  ),
  'arrow-right': <path d="M5 12h14M14 7l5 5-5 5" />,
  'arrow-left': <path d="M19 12H5M10 7l-5 5 5 5" />,
  'chevron-right': <path d="M8 5l7 7-7 7" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  download: <path d="M12 4v11M7 10l5 5 5-5M4 19h16" />,
  upload: <path d="M12 15V4M7 9l5-5 5 5M4 19h16" />,
  eye: (
    <>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  'sign-out': <path d="M10 4H5v16h5M14 8l5 4-5 4M19 12H9" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />,
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5M12 16h.01" />
    </>
  ),
  undo: <path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  redo: <path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />,
  repeat: (
    <path d="M4.5 11.5V10a3.5 3.5 0 0 1 3.5-3.5h11M16 3l3.5 3.5L16 10M19.5 12.5V14a3.5 3.5 0 0 1-3.5 3.5H5M8 21l-3.5-3.5L8 14" />
  ),
  pen: (
    <path d="M4 20l1-4.5L16.5 4a1.8 1.8 0 0 1 2.6 0l.9.9a1.8 1.8 0 0 1 0 2.6L8.5 19zM14 6.5l3.5 3.5" />
  ),
  external: (
    <path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4" />
  ),
} satisfies Record<string, ReactNode>;

/** Four windows, one of them the lit door. */
const mark = (
  <>
    <rect width="32" height="32" rx="9" fill="#16181d" />
    <rect x="8" y="7" width="7" height="7" rx="1.5" fill="#fff" />
    <rect x="17" y="7" width="7" height="7" rx="1.5" fill="#fff" />
    <rect x="8" y="16" width="7" height="7" rx="1.5" fill="#fff" />
    <rect x="17" y="16" width="7" height="9" rx="1.5" fill="#ffc83a" />
  </>
);

export type IconName = keyof typeof drawings;
export type IconKey = IconName | 'brand';

/** Without a size, the styles around it say how large it is. */
export function Icon({
  name,
  size,
  weight = 1.8,
}: {
  name: IconKey;
  size?: number;
  weight?: number;
}) {
  const shared = { width: size, height: size, focusable: false, 'aria-hidden': true } as const;
  return name === 'brand' ? (
    <svg viewBox="0 0 32 32" {...shared}>
      {mark}
    </svg>
  ) : (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={weight}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...shared}
    >
      {drawings[name]}
    </svg>
  );
}
