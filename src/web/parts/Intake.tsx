import { type PointerEvent, useId, useLayoutEffect, useRef, useState } from "react";
import type { Eaten, NutritionDay, Range } from "../../server/page/nutrition.ts";
import { amount, measureName, rounded, shortDay } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { ticks } from "./Chart.tsx";

/** An estimate to the nearest calorie would lie. */
export const about = (n: number) => amount(Math.abs(n) >= 200 ? Math.round(n / 10) * 10 : rounded(Math.round(n)));
export const wanted = ({ min, max }: Range, unit: string) => `${max === null ? t.nutrition.at_least(`${about(min)} ${unit}`) : min < max ? `${t.range(about(min), about(max))} ${unit}` : `${about(min)} ${unit}`}`;

const HEIGHT = 210;
const PAD = { top: 12, right: 44, bottom: 26, left: 6 };
/** Beyond so many days without a word, the line stops. */
const GAP = 4;
/** Of the aim: closer than that, an estimate is on it. */
const SAME = 0.03;
const mean = (values: number[]) => values.reduce((a, x) => a + x, 0) / values.length;
const inside = (n: number, { min, max }: Range) => n >= min && n <= (max ?? Infinity);

/** What was eaten day by day next to what they aim for, one thing at a time. */
export function Intake({ days, figures, quiet }: { days: NutritionDay[]; figures: Eaten[]; quiet: boolean }) {
  const [chosen, setChosen] = useState(figures[0]!.measure.id);
  const figure = figures.find((f) => f.measure.id === chosen) ?? figures[0]!;
  return (
    <section>
      {figures.length > 1 && (
        <div className="segments intake-tabs">
          {figures.map((f) => <button key={f.measure.id} aria-pressed={f === figure} onClick={() => setChosen(f.measure.id)}>{measureName({ ...f.measure, key: null })}</button>)}
        </div>
      )}
      <Against key={figure.measure.id} days={days} figure={figure} />
      {figure.key === "calories" && !figure.target && !quiet && <p className="note">{t.nutrition.no_target}</p>}
    </section>
  );
}

function Against({ days, figure: { key, measure, target, usual, fine, days: eaten } }: { days: NutritionDay[]; figure: Eaten }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [active, setActive] = useState<number | null>(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry!.contentRect.width)));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const told = days.flatMap((d, i) => (eaten[d.day] ? [{ i, day: d.day, complete: d.complete, value: eaten[d.day]!.value }] : []));
  const complete = told.filter((p) => p.complete);
  const aim = target ?? usual;
  const [from, to] = aim ? [aim.min, aim.max ?? aim.min] : [0, 0];
  const values = [...(complete.length > 1 ? complete : told).map((p) => p.value), ...(aim ? [from, to] : [])];
  const [least, most] = [Math.min(...values), Math.max(...values)];
  const room = (most - least || most || 1) * 0.12;
  const marks = ticks(Math.max(0, least - room), most + room);
  const [low, high] = [marks[0]!, marks.at(-1)!];
  const [right, bottom] = [width - PAD.right, HEIGHT - PAD.bottom];
  const x = (i: number) => PAD.left + 5 + ((right - PAD.left - 10) * i) / Math.max(1, days.length - 1);
  const y = (n: number) => PAD.top + (bottom - PAD.top) * (1 - (Math.min(high, Math.max(low, n)) - low) / (high - low));

  const runs: (typeof told)[] = [];
  for (const p of complete) {
    const last = runs.at(-1);
    if (last && p.i - last.at(-1)!.i <= GAP) last.push(p);
    else runs.push([p]);
  }
  const line = (run: typeof told) => run.map((p) => `${x(p.i)},${y(p.value)}`).join("L");
  const area = (edge: number) => runs.map((run) => `M${x(run[0]!.i)},${y(edge)}L${line(run)}L${x(run.at(-1)!.i)},${y(edge)}z`).join("");
  const beyond = (n: number) => {
    const past = !aim ? 0 : n > to ? n - to : n < from ? n - from : 0;
    return Math.abs(past) < SAME * to ? 0 : past;
  };
  const judge = (n: number) => (!beyond(n) || (fine && inside(n, fine)) ? "good" : "bad");
  const middle = (one: number, other: number) => (x(one) + x(other)) / 2;
  // One colour for each day, from halfway since the day before to halfway to the next.
  const slices = !aim || !fine ? [] : runs.flatMap((run) => run.map((p, n) => {
    const [start, end] = [n ? middle(run[n - 1]!.i, p.i) : x(p.i), n < run.length - 1 ? middle(p.i, run[n + 1]!.i) : x(p.i)];
    return { start, end, side: judge(p.value) };
  }));
  const shades = (["good", "bad"] as const).filter((side) => slices.some((z) => z.side === side));

  const near = active === null || !told.length ? null : told.reduce((a, p) => (Math.abs(p.i - active) < Math.abs(a.i - active) ? p : a));
  const value = near?.value ?? (complete.length ? mean(complete.map((p) => p.value)) : null);
  const gap = value === null ? 0 : beyond(value);
  const judged = value !== null && fine && (near?.complete ?? true) ? judge(value) : "";
  const said = !aim || value === null ? null : t.nutrition[target ? "beside" : "beside_usual"](!gap ? null : `${about(Math.abs(gap))} ${measure.unit}`, gap > 0);
  const burned = key === "calories" ? days.flatMap((d) => (d.burned ? [(d.burned.low + d.burned.high) / 2] : [])) : [];
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const at = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setActive(Math.round(((at - PAD.left - 5) / (right - PAD.left - 10)) * (days.length - 1)));
  };
  return (
    <div ref={box} className="chart against">
      <p className="readout">
        <strong>{value === null ? "–" : about(value)} <small>{measure.unit}</small></strong>
        <span>{near ? shortDay(near.day) : value === null ? t.nutrition.no_average : t.nutrition.a_day}{near && !near.complete ? `, ${t.nutrition.part.toLowerCase()}` : ""}<b className={judged}>{(!near || near.complete) && said}</b></span>
      </p>
      <svg className="intake-chart" width={width} height={HEIGHT} role="img" aria-label={`${measureName({ ...measure, key: null })}. ${[value !== null && `${about(value)} ${measure.unit} ${t.nutrition.a_day}`, said].filter(Boolean).join(", ")}`} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setActive(null)}>
        {marks.map((mark) => (
          <g key={mark}>
            <line x1={PAD.left} x2={right} y1={y(mark)} y2={y(mark)} className="grid" />
            <text x={width} y={y(mark) + 4} textAnchor="end">{amount(mark)}</text>
          </g>
        ))}
        {[0, Math.floor((days.length - 1) / 2), days.length - 1].map((i, n) => <text key={i} x={x(i)} y={HEIGHT - 4} textAnchor={(["start", "middle", "end"] as const)[n]}>{shortDay(days[i]!.day)}</text>)}
        {aim && (from < to ? <rect x={PAD.left} width={right - PAD.left} y={y(to)} height={y(from) - y(to)} className="band" /> : <line x1={PAD.left} x2={right} y1={y(from)} y2={y(from)} className="aim" />)}
        {shades.flatMap((side) => [{ edge: to, top: y(high), height: y(to) - y(high) }, { edge: from, top: y(from), height: y(low) - y(from) }].map(({ edge, top, height }, i) => (
          <g key={`${side}${i}`}>
            <clipPath id={`${id}${side}${i}`}>{slices.filter((z) => z.side === side).map((z) => <rect key={z.start} x={z.start} width={z.end - z.start} y={top} height={height} />)}</clipPath>
            <path d={area(edge)} clipPath={`url(#${id}${side}${i})`} className={side} />
          </g>
        )))}
        {near && <line x1={x(near.i)} x2={x(near.i)} y1={PAD.top} y2={bottom} className="axis" />}
        <path className="line" d={runs.map((run) => `M${line(run)}`).join("")} />
        {told.map((p) => <circle key={p.i} cx={x(p.i)} cy={y(p.value)} r={p === near ? 5 : p.complete ? 3 : 2.6} className={p.complete ? "full" : "hollow"} />)}
      </svg>
      <p className="legend">
        {complete.length > 0 && <span><i className="key eaten-line" /> {t.nutrition.eaten}</span>}
        {aim && <span><i className={`key ${from < to ? "band" : "aim"}`} /> {t.nutrition[target ? "target" : "usual"](wanted(aim, measure.unit))}</span>}
        {told.some((p) => !p.complete) && <span><i className="key hollow" /> {t.nutrition.part}</span>}
        {shades.map((side) => <span key={side}><i className={`key ${side}`} /> {t.nutrition.sides[side]}</span>)}
      </p>
      {burned.length > 0 && <p className="note">{t.nutrition.burn(`${about(mean(burned))} ${measure.unit}`)}</p>}
    </div>
  );
}
