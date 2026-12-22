import Link from 'next/link';
import styles from '@/components/notifications/Automatic.module.css';

const TABS = [
  { id: 'overdue', label: 'Overdue rent', href: '/notifications' },
  { id: 'automatic', label: 'Automatic', href: '/notifications/automatic' },
] as const;

/** Reminders a manager writes, and emails that go out by themselves. */
export function ReminderTabs({ current }: { current: (typeof TABS)[number]['id'] }) {
  return (
    <nav className={styles.tabs} aria-label="Reminders">
      {TABS.map(({ id, label, href }) => (
        <Link key={id} href={href} aria-current={id === current ? 'page' : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
