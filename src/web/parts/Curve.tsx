import { type PointerEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { amount, shortDay } from "../lib/client.ts";
import { ticks } from "./Chart.tsx";

const HEIGHT = 210;
const PAD = { top: 12, right: 44, bottom: 26, left: 6 };
/** Beyond so many steps without a word, the line stops. */
const GAP = 7;
type At = [x: number, y: number];
/** From each point to the next, a curve that never goes above or below both. */
function curve(points: At[]) {
  const slopes = points.slice(1).map(([x, y], i) => (y - points[i]![1]) / (x - points[i]![0]));
  const lean = points.map((_, i) => {
    const [before, after] = [slopes[i - 1], slopes[i]];
    if (before === undefined || after === undefined) return before ?? after ?? 0;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  return slopes.map((_, i) => {
    const [[ax, ay], [bx, by]] = [points[i]!, points[i + 1]!];
    const third = (bx - ax) / 3;
    return `C${ax + third},${ay + lean[i]! * third} ${bx - third},${by - lean[i + 1]! * third} ${bx},${by}`;
  });
}
const same = (values: number[]) => values.every((v) => v === values[0]);

export interface Point {
  /** Its place among the days. */
  i: number;
  value: number;
  /** Noted in part: paler, and never judged. */
  complete: boolean;
}
export type Side = "good" | "bad";
interface Props<P extends Point> {
  /** What the bottom of the chart goes through, one step each. */
  days: string[];
  told: P[];
  drawn: P[];
  /** What they aim for at each step, a range or twice the same. Null for a step before there was any aim. */
  aims: ([from: number, to: number] | null)[] | null;
  /** The side each step is on, or "more" when all that is above the aim is good, and below it bad. */
  judge: ((p: P) => Side) | "more" | null;
  readout: (near: P | null) => { value: string; unit?: string; note: string; said: string | null; side: Side | "" };
  label: string;
  legend: (shades: Side[]) => ReactNode;
  tone?: string;
  fromZero?: boolean;
}

/** What happened step by step, next to what they aim for. */
export function Curve<P extends Point>({ days, told, drawn, aims, judge, readout, label, legend, tone = "", fromZero = false }: Props<P>) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [active, setActive] = useState<number | null>(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry!.contentRect.width)));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const values = [...(drawn.length ? drawn : told).map((p) => p.value), ...(aims ?? []).flatMap((a) => a ?? []), ...(fromZero ? [0] : [])];
  const [least, most] = [Math.min(...values), Math.max(...values)];
  const room = (most - least || most || 1) * 0.12;
  const marks = ticks(Math.max(0, least - room), most + room);
  const [low, high] = [marks[0]!, marks.at(-1)!];
  const [right, bottom] = [width - PAD.right, HEIGHT - PAD.bottom];
  const x = (i: number) => PAD.left + 5 + ((right - PAD.left - 10) * i) / Math.max(1, days.length - 1);
  const y = (n: number) => PAD.top + (bottom - PAD.top) * (1 - (Math.min(high, Math.max(low, n)) - low) / (high - low));

  const runs: P[][] = [];
  for (const p of drawn) {
    const last = runs.at(-1);
    if (last && p.i - last.at(-1)!.i <= GAP) last.push(p);
    else runs.push([p]);
  }
  const points = (run: P[]) => run.map((p): At => [x(p.i), y(p.value)]);
  const area = (edge: (i: number) => number) => runs.map((run) => {
    const under = run.map((p): At => [x(p.i), y(edge(p.i))]).reverse();
    return `M${points(run)[0]}${curve(points(run)).join("")}L${under[0]}${curve(under).join("")}z`;
  }).join("");
  const line = (whole: boolean) => runs.flatMap((run) => curve(points(run)).map((piece, n) => ((run[n]!.complete && run[n + 1]!.complete) === whole ? `M${points(run)[n]}${piece}` : ""))).join("");
  const alone = runs.filter((run) => run.length === 1).flat();
  const middle = (one: number, other: number) => (x(one) + x(other)) / 2;
  // One colour for each step, from halfway since the one before to halfway to the next.
  const slices = !aims || !judge || judge === "more" ? [] : runs.flatMap((run) => run.flatMap((p, n) => {
    if (!p.complete) return [];
    const [start, end] = [n ? middle(run[n - 1]!.i, p.i) : x(p.i), n < run.length - 1 ? middle(p.i, run[n + 1]!.i) : x(p.i)];
    return [{ start, end, side: judge(p) }];
  }));
  const past = { good: (p: P) => p.complete && p.value > (aims?.[p.i]?.[1] ?? Infinity), bad: (p: P) => p.complete && p.value < (aims?.[p.i]?.[0] ?? -Infinity) };
  const shades = (["good", "bad"] as const).filter((side) => (judge === "more" ? drawn.some(past[side]) : slices.some((z) => z.side === side)));
  const range = aims !== null && aims.some((a) => a && a[0] < a[1]);
  const [from, to] = aims?.[0] ?? [0, 0];
  const edges = range ? [{ edge: () => to, top: y(high), height: y(to) - y(high) }, { edge: () => from, top: y(from), height: y(low) - y(from) }] : [{ edge: (i: number) => aims?.[i]?.[0] ?? 0, top: y(high), height: y(low) - y(high) }];
  const steps = (aims ?? []).flatMap((a, i) => (a ? [{ i, value: a[0], at: [x(i), y(a[0])] as At }] : []));
  const aimed = steps.map((s) => s.at);
  const over = steps.filter(({ i }) => drawn.find((p) => p.i === i)?.complete ?? true).map((s) => s.at);
  const beside = (side: Side) => (over.length ? `M${over[0]}${curve(over).join("")}V${y(side === "good" ? high : low)}H${over[0]![0]}z` : "");

  const near = active === null || !told.length ? null : told.reduce((a, p) => (Math.abs(p.i - active) < Math.abs(a.i - active) ? p : a));
  const { value, unit, note, said, side } = readout(near);
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const at = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setActive(Math.round(((at - PAD.left - 5) / (right - PAD.left - 10)) * (days.length - 1)));
  };
  return (
    <div ref={box} className={`chart against ${tone}`}>
      <p className="readout">
        <strong>{value} {unit && <small>{unit}</small>}</strong>
        <span>{note}<b className={side}>{said}</b></span>
      </p>
      <svg className="intake-chart" width={width} height={HEIGHT} role="img" aria-label={label} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setActive(null)}>
        {marks.filter((mark) => !fromZero || Number.isInteger(mark)).map((mark) => (
          <g key={mark}>
            <line x1={PAD.left} x2={right} y1={y(mark)} y2={y(mark)} className="grid" />
            <text x={width} y={y(mark) + 4} textAnchor="end">{amount(mark)}</text>
          </g>
        ))}
        {[...new Set([0, Math.floor((days.length - 1) / 2), days.length - 1])].map((i) => <text key={i} x={x(i)} y={HEIGHT - 4} textAnchor={i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"}>{shortDay(days[i]!)}</text>)}
        {range && <rect x={PAD.left} width={right - PAD.left} y={y(to)} height={y(from) - y(to)} className="band" />}
        {!range && aims && aimed.length > 0 && (steps.length === days.length && same(steps.map((s) => s.value)) ? <line x1={PAD.left} x2={right} y1={y(from)} y2={y(from)} className="aim" /> : <path d={aimed.length > 1 ? `M${aimed[0]}${curve(aimed).join("")}` : `M${aimed[0]![0] - 9},${aimed[0]![1]}h18`} className="aim" />)}
        <linearGradient id={`${id}under`} x2="0" y2="1"><stop offset="0" className="tone" /><stop offset="1" className="tone" stopOpacity="0" /></linearGradient>
        <path d={area(() => low)} fill={`url(#${id}under)`} className="under" />
        {shades.flatMap((shade) => edges.map(({ edge, top, height }, i) => (
          <g key={`${shade}${i}`}>
            <clipPath id={`${id}${shade}${i}`}>{judge === "more" ? <path d={beside(shade)} /> : slices.filter((z) => z.side === shade).map((z) => <rect key={z.start} x={z.start} width={z.end - z.start} y={top} height={height} />)}</clipPath>
            <path d={area(edge)} clipPath={`url(#${id}${shade}${i})`} className={shade} />
          </g>
        )))}
        {near && <line x1={x(near.i)} x2={x(near.i)} y1={PAD.top} y2={bottom} className="axis" />}
        <path className="line part" d={line(false)} />
        <path className="line" d={line(true)} />
        {[...alone, ...(near ? [near] : [])].map((p, n) => <circle key={n} cx={x(p.i)} cy={y(p.value)} r={p === near ? 5 : 3} className={p.complete ? "full" : "full part"} />)}
      </svg>
      <p className="legend">{legend(shades)}</p>
    </div>
  );
}
