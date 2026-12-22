import { HOME_LOOKS, hashOf, hueOf, type HomeLook } from './hues';

export type HomeKind = 'house' | 'townhomes' | 'apartment';

/** One home is a house, a few are townhomes and six or more a building. */
export const homeKind = (units: number): HomeKind =>
  units <= 1 ? 'house' : units < 6 ? 'townhomes' : 'apartment';

const WINDOW = '#fff4d6';
const CLOUD = 'M4 16h34a8 8 0 0 0-6-14 13 13 0 0 0-25 3A6 6 0 0 0 4 16Z';
/** Where the two clouds sit, by variant. */
const CLOUDS = [
  ['translate(112 18)', 'translate(30 46) scale(.7)'],
  ['translate(250 24)', 'translate(176 12) scale(.7)'],
  ['translate(56 28)', 'translate(306 52) scale(.7)'],
];

export function Tree({ x, small }: { x: number; small?: boolean }) {
  return (
    <>
      <path d={`M${x} 138v-18`} stroke="#0b5e47" strokeWidth="3" />
      <path
        d={
          small
            ? `M${x} 94c-11 0-11 32 0 34 11-2 11-34 0-34Z`
            : `M${x} 78c-15 0-15 44 0 46 15-2 15-46 0-46Z`
        }
        fill={small ? '#3fcf9f' : '#1cb382'}
      />
    </>
  );
}

function Window({
  x,
  y,
  lit = true,
  w = 14,
  h = 16,
}: {
  x: number;
  y: number;
  lit?: boolean;
  w?: number;
  h?: number;
}) {
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx="2" fill={lit ? WINDOW : '#ffffff80'} />
      <path
        d={`M${x + w / 2} ${y}v${h}M${x} ${y + h / 2}h${w}`}
        stroke="#17233a"
        strokeOpacity=".22"
        strokeWidth="1.500"
      />
    </>
  );
}

/** The building on its own, standing on y 136 between x 48 and x 196. */
export function Building({
  look,
  kind,
  variant,
}: {
  look: HomeLook;
  kind: HomeKind;
  variant: number;
}) {
  return (
    <>
      {kind === 'house' && (
        <>
          <path d="M148 84h34v52h-34Z" fill={look.shade} />
          <path d="M142 84l12-16h34v16Z" fill={look.roof} />
          <Window x={159} y={96} lit={variant !== 0} />
          <path d="M74 78l40-34 40 34v58H74Z" fill={look.wall} />
          <path d="M132 40h10v20l-10-9Z" fill={look.roof} />
          <path
            d="M66 82l48-41 48 41"
            fill="none"
            stroke={look.roof}
            strokeWidth="9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Window x={84} y={92} w={18} h={18} />
          <circle cx="114" cy="68" r="6" fill={WINDOW} />
          <path d="M116 136v-29a10 10 0 0 1 20 0v29Z" fill={look.door} />
          <circle cx="131" cy="119" r="1.600" fill="#fff" />
        </>
      )}
      {kind === 'townhomes' && (
        <>
          {[0, 1, 2].map((index) => {
            const x = 48 + index * 48;
            const high = index === 1 ? 8 : 0;
            return (
              <g key={index}>
                <path
                  d={`M${x} ${72 - high}l24-20 24 20v${64 + high}h-48Z`}
                  fill={index === 1 ? look.wall : look.shade}
                />
                <path
                  d={`M${x - 2} ${74 - high}l26-22 26 22`}
                  fill="none"
                  stroke={look.roof}
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <Window x={x + 8} y={82 - high} lit={index !== variant} w={12} h={14} />
                <Window x={x + 28} y={82 - high} w={12} h={14} />
                <path
                  d={`M${x + 16} 136v-22a8 8 0 0 1 16 0v22Z`}
                  fill={index === 1 ? look.door : look.roof}
                />
              </g>
            );
          })}
        </>
      )}
      {kind === 'apartment' && (
        <>
          <path d="M146 66h46v70h-46Z" fill={look.shade} />
          <path d="M142 60h54v8h-54Z" fill={look.roof} />
          <path d="M58 42h88v94H58Z" fill={look.wall} />
          <path d="M53 35h98v9H53Z" fill={look.roof} />
          <path d="M70 24h22v11H70Z" fill={look.shade} />
          {[54, 80].map((y) =>
            [68, 95, 122].map((x) => (
              <Window key={`${x}-${y}`} x={x} y={y} lit={(x + y + variant) % 4 !== 0} />
            )),
          )}
          {[76, 100].map((y) => (
            <g key={y}>
              <Window x={153} y={y} w={12} lit={y !== 76 || variant !== 2} />
              <Window x={173} y={y} w={12} />
            </g>
          ))}
          <Window x={68} y={108} />
          <Window x={122} y={108} lit={variant === 0} />
          <path d="M92 136v-24a10 10 0 0 1 20 0v24Z" fill={look.door} />
          <path d="M87 96h30v5H87Z" fill={look.roof} />
        </>
      )}
    </>
  );
}

/**
 * A home drawn in its own colours. The seed picks them, so a property looks the same everywhere it
 * is shown. Decorative: whatever shows it also names the property.
 */
export function HomeArt({
  seed,
  kind = 'house',
  className,
}: {
  seed: string;
  kind?: HomeKind;
  className?: string;
}) {
  const look = HOME_LOOKS[hueOf(seed)];
  // The sky and the windows differ from home to home as well.
  const variant = Math.floor(hashOf(seed) / 7) % 3;
  return (
    <svg
      className={className}
      viewBox="0 0 360 150"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      focusable="false"
      data-art={kind}
    >
      <rect width="360" height="150" fill={look.sky} />
      <circle cx={variant === 1 ? 78 : variant === 2 ? 270 : 286} cy="38" r="17" fill="#ffc64d" />
      <path d={CLOUD} fill="#fff" transform={CLOUDS[variant][0]} />
      <path d={CLOUD} fill="#fff" opacity=".8" transform={CLOUDS[variant][1]} />
      <path d="M0 126q50-20 104-6t112-4 144-2v36H0Z" fill={look.shade} opacity=".26" />
      <g transform="translate(60 0)">
        <Building look={look} kind={kind} variant={variant} />
      </g>
      <path d="M0 136h360v14H0Z" fill={look.roof} opacity=".92" />
      <Tree x={94} />
      <Tree x={272} small />
      <Tree x={variant === 0 ? 34 : 18} small />
      <Tree x={variant === 2 ? 322 : 340} />
      <path
        d="M44 137a13 13 0 0 1 25-3 9 9 0 0 1 11 3Zm254 0a11 11 0 0 1 21-3 8 8 0 0 1 9 3Z"
        fill="#1cb382"
      />
    </svg>
  );
}
