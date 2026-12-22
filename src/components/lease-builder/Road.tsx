'use client';

import { useState } from 'react';
import { HouseRocket } from '@/components/art/HouseRocket';
import { STEP_LOOKS } from './step-looks';
import styles from './lease-builder.module.css';

/** How far along the lease is. The rocket rides to the step that is open and stands up on the last. */
export function Road({ step, done }: { step: number; done: readonly boolean[] }) {
  const [flying, setFlying] = useState(false);
  const last = STEP_LOOKS.length - 1;
  return (
    <div className={styles.road} aria-hidden="true">
      {STEP_LOOKS.map(({ hue }, index) => (
        <i
          key={hue}
          data-hue={hue}
          data-state={
            index === last && step === last
              ? 'done'
              : index === step
                ? 'here'
                : done[index]
                  ? 'done'
                  : undefined
          }
        />
      ))}
      <span
        className={styles.rider}
        data-ready={step === last || undefined}
        style={{ left: `${step === last ? 100 : ((step + 0.5) / STEP_LOOKS.length) * 100}%` }}
        onTransitionStart={() => setFlying(true)}
        onTransitionEnd={() => setFlying(false)}
        onTransitionCancel={() => setFlying(false)}
      >
        <HouseRocket flying={flying} />
      </span>
    </div>
  );
}
