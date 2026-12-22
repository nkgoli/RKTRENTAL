import { HUES } from './hues';

const LASTS = 1900;
const GRAVITY = 0.0017;

type Piece = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  spin: number;
  turn: number;
  color: string;
  shape: 0 | 1 | 2;
};

/** Paper and dots thrown over the page from `origin`, for the few moments that deserve it. */
export function celebrate(origin?: Element | null) {
  // Skipped for anyone who asked for less motion, and where nothing can be drawn.
  if (!window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return;
  const canvas = document.createElement('canvas');
  const draw = canvas.getContext('2d');
  if (!draw) return;

  const { innerWidth: width, innerHeight: height } = window;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = width * scale;
  canvas.height = height * scale;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483000';
  document.body.append(canvas);

  const tokens = getComputedStyle(document.documentElement);
  const colors = HUES.map((hue) => tokens.getPropertyValue(`--hue-${hue}`).trim() || '#245bea');
  const box = origin?.getBoundingClientRect();
  const from = box
    ? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    : { x: width / 2, y: height * 0.36 };
  // Away from the nearest edge, so a button in a corner still fills the page.
  const lean = (width / 2 - from.x) / width;
  const pieces = Array.from({ length: 110 }, (_, index): Piece => {
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.25 + Math.random() * 0.75;
    return {
      ...from,
      vx: Math.cos(angle) * speed + lean * 1.1 * Math.random(),
      vy: Math.sin(angle) * speed * 0.8 - 0.35,
      size: 6 + Math.random() * 7,
      spin: Math.random() * Math.PI,
      turn: (Math.random() - 0.5) * 0.02,
      color: colors[index % colors.length],
      shape: (index % 3) as Piece['shape'],
    };
  });

  let last = performance.now();
  const start = last;
  const frame = (now: number) => {
    const step = Math.min(now - last, 40);
    const age = now - start;
    last = now;
    draw.setTransform(scale, 0, 0, scale, 0, 0);
    draw.clearRect(0, 0, width, height);
    draw.globalAlpha = Math.min(1, Math.max(0, (LASTS - age) / 500));
    for (const piece of pieces) {
      piece.vy += GRAVITY * step;
      piece.vx *= 1 - 0.0012 * step;
      piece.x += piece.vx * step;
      piece.y += piece.vy * step;
      piece.spin += piece.turn * step;
      draw.save();
      draw.translate(piece.x, piece.y);
      draw.rotate(piece.spin);
      draw.fillStyle = piece.color;
      if (piece.shape === 2) {
        draw.beginPath();
        draw.arc(0, 0, piece.size / 2.4, 0, Math.PI * 2);
        draw.fill();
      } else {
        // Paper seen edge-on as it tumbles.
        const flat = Math.abs(Math.cos(piece.spin * 1.7)) * 0.8 + 0.2;
        const long = piece.shape ? 1.7 : 1;
        draw.fillRect(
          (-piece.size * long) / 2,
          (-piece.size * flat) / 2,
          piece.size * long,
          piece.size * flat,
        );
      }
      draw.restore();
    }
    if (age < LASTS) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}
