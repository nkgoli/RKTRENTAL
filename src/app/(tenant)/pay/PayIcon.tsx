/** A card or a bank, beside their names. */
export function PayIcon({ name }: { name: 'card' | 'ach' }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      width="24"
      height="24"
    >
      {name === 'card' ? (
        <path d="M4.5 5.5h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM2.5 10h19M6.5 14.5h4" />
      ) : (
        <path d="M4 9.5L12 4l8 5.5zM6.5 9.5V17M10.2 9.5V17M13.8 9.5V17M17.5 9.5V17M4 20h16M5 17h14" />
      )}
    </svg>
  );
}
