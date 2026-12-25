import { useId } from "react";

/** From the lowest rank to the highest, light then dark: clay, bronze, volcanic glass, gold, sky, sun, void, first light. */
export const COLORS: readonly (readonly [string, string])[] = [
  ["#a3978c", "#5d534b"], ["#dd9a5c", "#824622"], ["#8175a6", "#231b36"], ["#ffd666", "#c07f16"],
  ["#5fe3dc", "#176a8f"], ["#ff9d42", "#d3253f"], ["#c063ff", "#45149b"], ["#ff8ae2", "#3f8cff"],
];
const disc = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
/** Drawn in a square of 48: dust, a shield mark, a shard, a bolt, a sky held up, a star, a split planet, a galaxy. */
const MARKS = [
  disc(24, 25, 5.5) + disc(15.5, 18, 2) + disc(32, 16, 2.6) + disc(33.5, 31, 1.7) + disc(16, 32, 1.4),
  "M24 13l10 21h-6l-4-9.500-4 9.500h-6z",
  "M25.500 11l-8.500 13 4.500 12 2-12zM27.500 12l-2 12-2 13h4.500l4.500-15z",
  "M27.500 11L15.500 26h7L20 37l12.500-16h-7.300z",
  `${disc(24, 18, 6)}M12.500 22c1.500 9 6 14 11.500 14s10-5 11.500-14l-4.200-.8C30 27.500 27.500 31 24 31s-6-3.500-7.300-9.800z`,
  "M24 10c1.600 9 5 12.400 14 14-9 1.600-12.400 5-14 14-1.600-9-5-12.400-14-14 9-1.600 12.400-5 14-14z",
  "M22.500 13.200a11 11 0 0 0-2.500 21l2.800-6-4-4 5.200-5zM27 13.400l1.500 6.300-5 4.700 4 4-3 6.600a11 11 0 0 0 2.500-21.600z",
  `${disc(24, 24, 3.4)}M24 12c7.500 0 12 5 12 11.500-2.200-4.500-6.500-7-11.500-6-4.500.9-6.500 4-6.500 7-3.800-5.500-.5-12.500 6-12.500zM24 36c-7.500 0-12-5-12-11.500 2.200 4.500 6.500 7 11.500 6 4.500-.9 6.500-4 6.500-7 3.800 5.500.5 12.500-6 12.500z`,
];
const CREST = "M24 1.500l19.500 11.250v22.500L24 46.500 4.500 35.250v-22.500z";
/** The light falls from the top left. */
const LIT = "M24 1.500L4.500 12.750v22.500L24 24z";
const SHADED = "M24 24l19.500-11.250v22.500L24 46.500z";

/** The mark alone, for the pyramid. */
export const Mark = ({ grade }: { grade: number }) => <svg viewBox="10 10 28 28" aria-hidden="true"><path d={MARKS[grade]} fill="currentColor" /></svg>;

/** The crest of a rank. */
export function Emblem({ grade }: { grade: number }) {
  const id = useId();
  const [light, dark] = COLORS[grade]!;
  return (
    <svg className="emblem" viewBox="0 0 48 48" aria-hidden="true">
      <linearGradient id={id} x2="0.6" y2="1"><stop stopColor={light} /><stop offset="1" stopColor={dark} /></linearGradient>
      <path d={CREST} fill={`url(#${id})`} /><path d={LIT} fill="#fff" opacity="0.18" /><path d={SHADED} opacity="0.2" /><path d={MARKS[grade]} fill="#fff" />
    </svg>
  );
}

/** The same crest on a canvas. */
export function drawEmblem(c: CanvasRenderingContext2D, grade: number, x: number, y: number, side: number) {
  const [light, dark] = COLORS[grade]!;
  const paint = c.createLinearGradient(0, 0, 29, 48);
  paint.addColorStop(0, light);
  paint.addColorStop(1, dark);
  c.save();
  c.translate(x, y);
  c.scale(side / 48, side / 48);
  for (const [path, fill] of [[CREST, paint], [LIT, "#ffffff2e"], [SHADED, "#00000033"], [MARKS[grade]!, "#ffffff"]] as const) {
    c.fillStyle = fill;
    c.fill(new Path2D(path));
    c.shadowColor = "transparent";
  }
  c.restore();
}
