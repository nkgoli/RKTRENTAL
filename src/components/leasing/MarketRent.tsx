'use client';

import { useEffect, useState } from 'react';
import { loadMarketAction } from '@/app/(manager)/leasing/actions';
import { usd } from '@/lib/homes/look';
import { marketScale } from '@/lib/leasing/steps';
import type { Market } from '@/lib/leasing/types';
import look from '../look/look.module.css';
import { cx } from '../ui/cx';
import styles from './leasing.module.css';

/** What homes like this one rent for, and where a rent stands among them. */
export function MarketRent({ home, cents }: { home: string; cents: number }) {
  // Undefined until it is there, null where nobody can say.
  const [market, setMarket] = useState<Market | null>();
  useEffect(() => {
    let shown = true;
    loadMarketAction(home).then(
      (answer) => shown && setMarket(answer),
      () => shown && setMarket(null),
    );
    return () => {
      shown = false;
    };
  }, [home]);
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Market rent</h2>
        <a className={look.text} href={`/rent-comps?unit=${home}`}>
          {market
            ? `${market.count} ${market.sample ? 'sample ' : ''}${market.count === 1 ? 'home' : 'homes'}${market.sample ? '' : ' nearby'}`
            : 'Compare'}
        </a>
      </div>
      {market === undefined && <div className={cx(look.wait, styles.ahead)} />}
      {market && <Scale market={market} cents={cents} />}
    </section>
  );
}

function Scale({ market: { lowCents, highCents }, cents }: { market: Market; cents: number }) {
  const { from, to, at } = marketScale(cents, lowCents, highCents);
  const price = usd(cents);
  const band = { marginLeft: `${from}%`, marginRight: `${100 - to}%` };
  return (
    <>
      <div className={styles.price}>
        {at !== null && (
          <>
            {/* Half of the price is about four pixels for each of its characters. */}
            <span style={{ flexBasis: `calc(${at}% - ${price.length * 4.15}px)` }} />
            <b>
              <span className="sr-only">This home: </span>
              {price}
            </b>
          </>
        )}
      </div>
      <div className={styles.scale}>
        <span style={{ left: `${from}%`, right: `${100 - to}%` }} />
        {at !== null && <i style={{ left: `clamp(2px, ${at}%, 100% - 2px)` }} />}
      </div>
      <div className={cx(styles.ends, look.mute, look.small)} style={band}>
        <span>
          <span className="sr-only">Others from </span>
          {usd(lowCents)}
        </span>
        <span>
          <span className="sr-only">to </span>
          {usd(highCents)}
        </span>
      </div>
    </>
  );
}
