import { areaHue } from '@/components/art/hues';
import { PageHeader } from '@/components/shell/PageHeader';
import { Icon } from '@/components/shell/Icons';
import { managerNav } from '@/components/shell/nav';
import { requireManagerRole } from '@/lib/auth/access';
import { signOutAction } from '@/app/(auth)/sign-out/actions';
import styles from './more.module.css';

/** Every section of the app as one tile, for phones, where the menu has no room for them all. */
export default async function MorePage() {
  await requireManagerRole();
  const sections = managerNav
    .flatMap((group) => group.items)
    .filter((item) => !item.hidden || item.href === '/notifications');
  return (
    <>
      <PageHeader title="All sections" />
      <ul className={styles.sections}>
        {sections.map(({ href, icon, label }) => (
          <li key={href}>
            <a href={href} data-hue={areaHue(icon)}>
              <Icon name={icon} />
              {label}
            </a>
          </li>
        ))}
      </ul>
      <form action={signOutAction}>
        <button className="btn btn-secondary" type="submit">
          <Icon name="sign-out" />
          Sign out
        </button>
      </form>
    </>
  );
}
