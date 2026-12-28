'use client';

import { repairStatus } from '@/lib/homes/look';
import type { OpenRepair } from '@/lib/homes/types';
import type { RepairStage } from '@/lib/maintenance/stages';
import look from '../look/look.module.css';
import { cx } from '../ui/cx';
import styles from './homes.module.css';

/** What is open in a home, or in a building on its own, as their panels show it. */

type Shown = {
  repairs: OpenRepair[];
  /** Opens the form: for one of them, or for a new one. */
  start: (more?: { repair: string; stage?: RepairStage }) => void;
};

/** What is most likely to be done next: somebody gets the one that waits, or there is another. */
export function NextRepair({ repairs, start }: Shown) {
  const waiting = repairs.find(({ status, bookedFor }) => status === 'NEW' && !bookedFor);
  return (
    <button
      type="button"
      className="btn btn-primary"
      onClick={() => start(waiting && { repair: waiting.id, stage: 'BOOKED' })}
    >
      {waiting ? 'Assign' : 'New repair'}
    </button>
  );
}

export function Repairs({ repairs, start }: Shown) {
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Repairs</h2>
        <button type="button" className={look.text} onClick={() => start()}>
          New
        </button>
      </div>
      {repairs.map((repair) => (
        <button
          key={repair.id}
          type="button"
          className={cx(look.line, styles.repair)}
          onClick={() => start({ repair: repair.id })}
        >
          <span>{repair.title}</span>
          <span className={look.mute}>{repairStatus(repair)}</span>
        </button>
      ))}
      {!repairs.length && <div className={cx(look.line, look.mute)}>None open</div>}
    </section>
  );
}
