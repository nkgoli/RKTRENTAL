import { PageHeader } from '@/components/shell/PageHeader';
import { Icon } from '@/components/shell/Icons';
import { MANAGER_PAGES, PLACES } from '@/components/shell/nav';
import { requireManagerRole } from '@/lib/auth/access';
import { signOutAction } from '@/app/(auth)/sign-out/actions';
import styles from './more.module.css';

const GROUPS = [...PLACES, { key: 'account', label: 'Account' }];

/** Every page of the app, under the place it belongs to. */
export default async function MorePage() {
  await requireManagerRole();
  return (
    <>
      <PageHeader title="All sections" />
      <div className={styles.groups}>
        {GROUPS.map(({ key, label: name }) => (
          <section key={key} aria-labelledby={`more-${key}`}>
            <h2 id={`more-${key}`}>{name}</h2>
            <ul>
              {MANAGER_PAGES.filter(({ place, hidden }) => place === key && !hidden).map(
                ({ href, icon, label }) => (
                  <li key={href}>
                    <a href={href}>
                      <Icon name={icon} />
                      {label}
                    </a>
                  </li>
                ),
              )}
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
