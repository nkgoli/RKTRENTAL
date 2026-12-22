import type { ReactNode } from 'react';
import { cx } from '../ui/cx';
import styles from './art.module.css';

const NAVY = '#133481';
const line = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const lease = (
  <>
    <g transform="rotate(9 150 80)">
      <rect x="100" y="18" width="92" height="118" rx="8" fill="#9dbdff" />
    </g>
    <g transform="rotate(-5 128 78)">
      <path d="M82 22a8 8 0 0 1 8-8h64l22 22v92a8 8 0 0 1-8 8H90a8 8 0 0 1-8-8Z" fill="#fff" />
      <path d="M154 14l22 22h-16a6 6 0 0 1-6-6Z" fill="#c9dbff" />
      <path d="M96 34h38" {...line} stroke="#245bea" strokeWidth="8" />
      <path d="M96 54h64M96 66h64M96 78h46" {...line} stroke="#cfdefc" strokeWidth="5" />
      <path
        d="M98 112c6-14 12-14 10-4s4 8 9-1 9-5 7 2 6 4 12-1"
        {...line}
        stroke={NAVY}
        strokeWidth="3"
      />
      <path d="M96 121h50" {...line} stroke="#9dbdff" strokeWidth="2" />
    </g>
    <g transform="rotate(38 190 74)">
      <path d="M183 26h15v70h-15Z" fill="#ffb327" />
      <path d="M183 26a7.500 7.500 0 0 1 15 0v8h-15Z" fill="#f4583a" />
      <path d="M183 96h15l-7.500 17Z" fill="#ffe1b0" />
      <path d="M187.300 106h6.400l-3.200 7Z" fill={NAVY} />
    </g>
    <circle cx="70" cy="104" r="14" fill="none" stroke="#ffb327" strokeWidth="7" />
    <path d="M62 116l-18 18m6-6 7 7m-14 0 6 6" {...line} stroke="#ffb327" strokeWidth="6" />
  </>
);

const payments = (
  <>
    <path d="M74 86c-14-2-14-16-4-16 7 0 6 9 0 8" {...line} stroke="#f0629d" strokeWidth="4" />
    <path d="M100 112h16v24h-16Zm46 0h16v24h-16Z" fill="#e63c87" />
    <ellipse cx="130" cy="86" rx="56" ry="40" fill="#ff8fbb" />
    <path d="M150 56l24-12 2 28Z" fill="#e63c87" />
    <ellipse cx="183" cy="90" rx="12" ry="15" fill="#e63c87" />
    <path d="M180 86v7m6-7v7" {...line} stroke="#8f1f57" strokeWidth="3" />
    <circle cx="163" cy="78" r="4" fill={NAVY} />
    <path d="M112 53q15-6 32-1" {...line} stroke="#8f1f57" strokeWidth="5" />
    <circle cx="128" cy="22" r="17" fill="#ffc64d" />
    <circle cx="128" cy="22" r="11.500" fill="none" stroke="#f0980f" strokeWidth="2.500" />
    <path
      d="M132 18c-3-3-9-2-8 1.500s8 2 8 5.500-6 4-9 1M128 13v18"
      {...line}
      stroke="#a4531a"
      strokeWidth="2.200"
    />
    {[128, 118, 108].map((y) => (
      <g key={y}>
        <rect x="206" y={y - 5} width="42" height="10" rx="5" fill="#ffc64d" />
        <path d={`M214 ${y}h26`} {...line} stroke="#f0980f" strokeWidth="2.200" />
      </g>
    ))}
    <rect x="212" y="93" width="42" height="10" rx="5" fill="#ffc64d" />
    <path d="M220 98h26" {...line} stroke="#f0980f" strokeWidth="2.200" />
  </>
);

const maintenance = (
  <>
    <g transform="rotate(-14 104 60)">
      <path d="M98 38h12v52H98Z" fill="#5b8cff" />
      <path d="M96 5v14l8 5 8-5V5a19.500 19.500 0 1 1-16 0Z" fill="#245bea" />
    </g>
    <g transform="rotate(10 164 56)">
      <path d="M159 34h11v56h-11Z" fill="#a4531a" />
      <path d="M142 18h36q10 0 14 12h-14v6h-36Z" fill={NAVY} />
    </g>
    <path d="M130 30h10v34h-10Z" fill="#0797ba" />
    <path d="M133 62h4v30h-4Z" fill="#c4d2ea" />
    <path d="M112 78v-6a7 7 0 0 1 7-7h32a7 7 0 0 1 7 7v6" {...line} stroke={NAVY} strokeWidth="7" />
    <rect x="72" y="76" width="126" height="60" rx="9" fill="#f4583a" />
    <path d="M72 85a9 9 0 0 1 9-9h108a9 9 0 0 1 9 9v13H72Z" fill="#ff7d5f" />
    <rect x="124" y="88" width="22" height="20" rx="4" fill="#ffc64d" />
    <circle cx="135" cy="98" r="3" fill="#a4531a" />
    <path d="M222 136v-26a12 12 0 0 1 24 0v26Z" fill="#ffc64d" />
    <path d="M216 136h36v-6h-36Z" fill="#f0980f" />
    <path d="M222 118h24v-7h-24Z" fill="#fff" />
  </>
);

const applications = (
  <>
    <rect x="84" y="16" width="96" height="120" rx="11" fill="#7b4fe0" />
    <rect x="94" y="30" width="76" height="97" rx="5" fill="#fff" />
    <rect x="113" y="8" width="38" height="19" rx="7" fill="#ffc64d" />
    <circle cx="110" cy="50" r="9" fill="#ff8fbb" />
    <path d="M126 46h32M126 55h20" {...line} stroke="#d9ccfb" strokeWidth="5" />
    {[76, 94, 112].map((y, index) => (
      <g key={y}>
        <circle cx="108" cy={y} r="7" fill={index < 2 ? '#1cb382' : '#ece6ff'} />
        {index < 2 && (
          <path d={`M104.500 ${y}l2.500 3 5-5.500`} {...line} stroke="#fff" strokeWidth="2.400" />
        )}
        <path d={`M124 ${y}h${index === 1 ? 24 : 34}`} {...line} stroke="#d9ccfb" strokeWidth="5" />
      </g>
    ))}
    <path
      d="M186 104c18 4 30-6 26-20s-20-8-14 4 30 2 36-18"
      {...line}
      stroke="#a384f5"
      strokeWidth="2.500"
      strokeDasharray="1 7"
    />
    <path d="M214 46l42-24-14 44-11-12Z" fill="#4cc6e4" />
    <path d="M231 54l25-32-32 28 1 15Z" fill="#0797ba" />
  </>
);

const tenants = (
  <>
    <path d="M66 26a8 8 0 0 1 8-8h112a8 8 0 0 1 8 8v110H66Z" fill="#ffc2da" />
    <path d="M98 46a32 32 0 0 1 64 0v90H98Z" fill="#8f1f57" />
    <path d="M104 48a26 26 0 0 1 52 0v88h-52Z" fill="#245bea" />
    <path d="M112 50a18 18 0 0 1 36 0v6h-36Z" fill="#ffefc9" />
    <path d="M130 32v24" stroke="#245bea" strokeWidth="4" />
    <rect x="113" y="66" width="34" height="24" rx="3" fill="#5b8cff" />
    <rect x="113" y="100" width="34" height="26" rx="3" fill="#5b8cff" />
    <circle cx="148" cy="96" r="3.500" fill="#ffc64d" />
    <path d="M78 52h12v18H78Z" fill="#ffc64d" />
    <path d="M76 52l8-9 8 9Zm2 18h12l-3 5h-6Z" fill="#8f1f57" />
    <rect x="86" y="131" width="88" height="9" rx="4.500" fill="#f4583a" />
    <path
      d="M216 108c-18-4-22-24-14-34 10 6 15 18 14 34Zm0 0c-2-20 6-38 20-42 6 16-4 36-20 42Z"
      fill="#1cb382"
    />
    <path d="M216 110c-10-10-10-34-2-48 10 12 12 34 2 48Z" fill="#3fcf9f" />
    <path d="M200 108h32l-5 28h-22Z" fill="#ff7d5f" />
    <path d="M198 104h36v8h-36Z" fill="#f4583a" />
  </>
);

const documents = (
  <>
    <path d="M70 40a8 8 0 0 1 8-8h38l12 13h60a8 8 0 0 1 8 8v75H70Z" fill="#0797ba" />
    <g transform="rotate(-6 126 74)">
      <rect x="92" y="20" width="66" height="90" rx="5" fill="#fff" />
      <path d="M102 34h30M102 46h44M102 58h44" {...line} stroke="#bfe7f3" strokeWidth="5" />
    </g>
    <g transform="rotate(7 160 74)">
      <rect x="128" y="26" width="62" height="86" rx="5" fill="#ffefc9" />
      <path d="M138 40h28M138 52h40" {...line} stroke="#ffc64d" strokeWidth="5" />
    </g>
    <path
      d="M62 74a8 8 0 0 1 8-8h126a8 8 0 0 1 8 9l-8 54a8 8 0 0 1-8 7H78a8 8 0 0 1-8-7Z"
      fill="#4cc6e4"
    />
    <rect x="112" y="92" width="42" height="18" rx="5" fill="#fff" />
    <path d="M121 101h24" {...line} stroke="#0797ba" strokeWidth="4" />
  </>
);

const returns = (
  <>
    {[
      [68, 44, '#8fe3c5'],
      [100, 62, '#3fcf9f'],
      [132, 80, '#1cb382'],
      [164, 104, '#0a9f6e'],
    ].map(([x, height, fill]) => (
      <rect
        key={x}
        x={x}
        y={136 - Number(height)}
        width="24"
        height={height}
        rx="5"
        fill={String(fill)}
      />
    ))}
    <path
      d="M58 84c40-6 80-16 126-58"
      {...line}
      stroke="#ffb327"
      strokeWidth="3.500"
      strokeDasharray="1 9"
    />
    <g transform="translate(182 2) rotate(38 26 26) scale(.72)">
      <path d="M22 63h20c1 9-4 13-10 24C26 76 21 72 22 63Z" fill="#ff8a3d" />
      <path d="M13 36C5 41 2 49 2 60l11-5Zm38 0c8 5 11 13 11 24l-11-5Z" fill="#f4583a" />
      <path d="M13 28 32 8l19 20v32H13Z" fill="#fff" />
      <path d="M32 8l19 20v32H32Z" fill="#dfeaff" />
      <path d="M8 32 32 6l24 26" {...line} stroke="#245bea" strokeWidth="7" />
      <circle cx="32" cy="38" r="8.500" fill={NAVY} />
      <circle cx="32" cy="38" r="6" fill="#b4f1ff" />
      <path d="M18 60h28v4H18Z" fill={NAVY} />
    </g>
  </>
);

const pane = (x: number, y: number, fill = '#fff4d6') => (
  <rect key={`${x}-${y}`} x={x} y={y} width="11" height="13" rx="2" fill={fill} />
);
const properties = (
  <>
    <path d="M150 34h58v102h-58Z" fill="#5b8cff" />
    <path d="M146 28h66v9h-66Z" fill={NAVY} />
    {[48, 70, 92].flatMap((y) =>
      [159, 175, 191].map((x) => pane(x, y, (x + y) % 3 ? '#fff4d6' : '#9dbdff')),
    )}
    <path d="M172 136v-18a7 7 0 0 1 14 0v18Z" fill="#ffc64d" />
    <path d="M84 74l36-31 36 31v62H84Z" fill="#ffc64d" />
    <path d="M78 78l42-36 42 36" {...line} stroke="#a4311a" strokeWidth="9" />
    <circle cx="120" cy="68" r="6" fill="#fff4d6" />
    {pane(94, 88)}
    {pane(135, 88)}
    <path d="M112 136v-26a8 8 0 0 1 16 0v26Z" fill="#f4583a" />
    <path d="M40 90l24-20 24 20v46H40Z" fill="#ff8fbb" />
    <path d="M36 93l28-24 28 24" {...line} stroke="#8f1f57" strokeWidth="7" />
    {pane(58, 92)}
    <path d="M57 136v-18a7 7 0 0 1 14 0v18Z" fill="#8f1f57" />
    <path d="M230 138v-20" stroke="#0b5e47" strokeWidth="4" />
    <path d="M230 74c-16 0-16 46 0 50 16-4 16-50 0-50Z" fill="#1cb382" />
    <path d="M96 24h26a7 7 0 0 0-5-12 11 11 0 0 0-20 2 5 5 0 0 0-1 10Z" fill="#fff" />
  </>
);

const SCENES = {
  properties,
  tenants,
  applications,
  leases: lease,
  payments,
  maintenance,
  documents,
  returns,
} satisfies Record<string, ReactNode>;
export type SceneName = keyof typeof SCENES;

/** A small drawing of what a page is about, beside its main figure. Decorative. */
export function Scene({ name, className }: { name: SceneName; className?: string }) {
  return (
    <svg
      className={cx(styles.scene, className)}
      viewBox="30 0 230 142"
      aria-hidden="true"
      focusable="false"
      data-scene={name}
    >
      <ellipse cx="146" cy="137" rx="108" ry="4.500" fill={NAVY} opacity=".12" />
      {SCENES[name]}
    </svg>
  );
}
