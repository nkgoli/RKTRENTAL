import type { Home } from '@/lib/homes/types';
import { chosenOf, factsOf, incomeTimes, shortOf } from '@/lib/leasing/steps';
import type { Applicant, Opening, Rules } from '@/lib/leasing/types';
import look from '../look/look.module.css';
import { cx } from '../ui/cx';
import styles from './leasing.module.css';

/** So many stand beside each other; more than that scroll past the names of the rows. */
const FIT = 3;

/** What can be done about one of them. */
export type AboutApplicant = {
  choose: (one: Applicant) => void;
  screen: (one: Applicant) => void;
  report: (one: Applicant) => void;
  decline: (one: Applicant) => void;
};

/** Where all who applied for a home are listed, or one of them is shown. */
export const applicantsHref = ({ building, home }: Opening, applicant?: string) =>
  `/applications?${new URLSearchParams({ propertyId: building.id, unitId: home.id, ...(applicant && { applicant }) })}`;

/** Everybody who wants a home, side by side. */
export function Applicants({
  opening,
  rules,
  today,
  doing,
  about,
  openRules,
}: {
  opening: Opening;
  rules: Rules;
  today: string;
  /** Whose button was pressed and hasn't answered yet. */
  doing: string;
  about: AboutApplicant;
  openRules: () => void;
}) {
  const { applicants, askCents } = opening;
  const many = applicants.length > FIT;
  const facts = factsOf(applicants, { askCents, rules, today });
  const chosen = chosenOf(applicants);
  const incomes = chosen.flatMap(({ incomeCents }) => incomeCents ?? []);
  const together = incomes.reduce((sum, income) => sum + income, 0);
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Applicants</h2>
        <button type="button" className={look.text} onClick={openRules}>
          Your rules
        </button>
      </div>
      <div
        className={styles.scroll}
        // The keyboard has to get to what is out of sight.
        {...(many && { role: 'region', 'aria-label': 'Applicants', tabIndex: 0 })}
      >
        <table
          className={styles.compare}
          // The last one in sight is cut off, so that it is plain that there are more.
          style={many ? { width: `${24 + applicants.length * 29}%` } : undefined}
        >
          <thead>
            <tr>
              <td />
              {applicants.map(({ id, name }) => (
                <th key={id} scope="col">
                  <a href={applicantsHref(opening, id)}>{name}</a>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {facts.map(({ label, values }) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {values.map(({ text, bad }, index) => (
                  <td key={applicants[index].id} className={bad ? styles.bad : undefined}>
                    {text || <span className={look.mute}>–</span>}
                    {bad && <span className="sr-only">, outside your rules</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td />
              {applicants.map((one) => (
                <td key={one.id}>
                  <Next one={one} doing={doing === one.id} about={about} />
                </td>
              ))}
            </tr>
            {chosen.length < applicants.length && (
              <tr>
                <td />
                {applicants.map((one) => (
                  <td key={one.id}>
                    {!one.chosen && (
                      <button
                        type="button"
                        className={styles.no}
                        aria-label={`Decline: ${one.name}`}
                        disabled={doing === one.id}
                        onClick={() => about.decline(one)}
                      >
                        Decline
                      </button>
                    )}
                  </td>
                ))}
              </tr>
            )}
          </tfoot>
        </table>
      </div>
      {chosen.length > 1 && incomes.length > 0 && askCents > 0 && (
        <div className={look.line}>
          <span>Together</span>
          <span
            className={
              shortOf({ incomeCents: together, ...UNKNOWN }, askCents, rules).income
                ? styles.bad
                : undefined
            }
          >
            {incomeTimes(together, askCents)}
          </span>
        </div>
      )}
    </section>
  );
}

const UNKNOWN = { credit: null, background: null, evictions: null };

/** The home went to somebody else, and nobody has told them yet. */
export function NotChosen({
  opening,
  people,
  doing,
  decline,
}: {
  opening: Opening;
  people: NonNullable<Home['leftOver']>['people'];
  /** Whose button was pressed and hasn't answered yet. */
  doing: string[];
  decline: (ids: string[]) => void;
}) {
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Not chosen</h2>
        {people.length > 1 && (
          <button
            type="button"
            className={look.text}
            disabled={doing.length > 0}
            onClick={() => decline(people.map(({ id }) => id))}
          >
            Decline all
          </button>
        )}
      </div>
      {people.map(({ id, name }) => (
        <div key={id} className={look.line}>
          <a href={applicantsHref(opening, id)}>{name}</a>
          <button
            type="button"
            className={look.text}
            aria-label={`Decline: ${name}`}
            disabled={doing.includes(id)}
            onClick={() => decline([id])}
          >
            Decline
          </button>
        </div>
      ))}
    </section>
  );
}

/** The one thing to do next about an applicant. */
function Next({
  one,
  doing,
  about: { choose, screen, report },
}: {
  one: Applicant;
  doing: boolean;
  about: AboutApplicant;
}) {
  const [label, act] = one.chosen
    ? (['Chosen', choose] as const)
    : one.stage === 'ready'
      ? (['Choose', choose] as const)
      : one.screens && one.stage !== 'screening'
        ? (['Screen', screen] as const)
        : (['Report', report] as const);
  return (
    <button
      type="button"
      className={cx('btn', one.chosen ? 'btn-primary' : 'btn-secondary')}
      aria-label={`${act === report ? 'Add report' : label}: ${one.name}`}
      disabled={doing}
      onClick={() => act(one)}
    >
      {label}
    </button>
  );
}
