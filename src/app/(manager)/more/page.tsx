import { PageHeader } from '@/components/shell/PageHeader';
import { Icon } from '@/components/shell/Icons';
import { pagesIn, placesOf } from '@/components/shell/nav';
import { requireTeam } from '@/lib/auth/access';
import { signOutAction } from '@/app/(auth)/sign-out/actions';
import styles from './more.module.css';

const ACCOUNT = { key: 'account', label: 'Account' } as const;

/** Every page somebody has, under the place it belongs to. */
export default async function MorePage() {
  const session = await requireTeam();
  const groups = [...placesOf(session), ACCOUNT]
    .map((group) => ({ ...group, pages: pagesIn(group.key, session) }))
    .filter(({ pages }) => pages.length);
  return (
    <>
      <PageHeader title="All sections" />
      <div className={styles.groups}>
        {groups.map(({ key, label: name, pages }) => (
          <section key={key} aria-labelledby={`more-${key}`}>
            <h2 id={`more-${key}`}>{name}</h2>
            <ul>
              {pages.map(({ href, icon, label }) => (
                <li key={href}>
                  <a href={href}>
                    <Icon name={icon} />
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <form action={signOutAction}>
        <button className="btn btn-secondary" type="submit">
          <Icon name="sign-out" />
          Sign out
        </button>
      </form>
    </>
  );
}
