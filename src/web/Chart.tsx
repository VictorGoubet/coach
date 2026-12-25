import { type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import type { StatsResult } from "../server/stats.ts";
import { addDays, diffDays } from "../server/time.ts";
import { covers } from "./Events.tsx";
import { amount, monthName, quantity, rounded, shortDay } from "./client.ts";
import { t } from "./language.ts";

type By = "day" | "week" | "month";
const HEIGHT = 150;
const PAD = { top: 10, right: 40, bottom: 24, left: 4 };

const next = (day: string, by: By) =>
  by === "day" ? addDays(day, 1) : by === "week" ? addDays(day, 7) : `${addDays(`${day.slice(0, 7)}-28`, 4).slice(0, 7)}-01`;

const bucketName = (day: string, by: By) => (by === "month" ? monthName(day) : by === "week" ? t.week_of(shortDay(day)) : shortDay(day));

function ticks(min: number, max: number): number[] {
  const raw = (max - min) / 2 || 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
  const first = Math.floor(min / step) * step;
  const found: number[] = [];
  for (let t = first; ; t += step) {
    found.push(Number(t.toFixed(6)));
    if (t >= max - step * 1e-6) return found;
  }
}

/** Many minutes read better, and count better on an axis, as hours. */
function inHours(stats: StatsResult): StatsResult {
  if (stats.unit !== "min" || !stats.buckets.some((b) => (b.value ?? 0) >= 120)) return stats;
  const buckets = stats.buckets.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, typeof v === "number" && k !== "days" ? v / 60 : v])) as typeof b);
  return { ...stats, unit: "h", buckets };
}

/** What was meant, drawn as a line over the bars of what was done. */
export interface Aim {
  points: { start: string; value: number }[];
  names: { done: string; aim: string };
  say: (value: number) => string;
}

export function Chart({ type, by, stats: given, aim }: { type: "line" | "bars"; by: By; stats: StatsResult; aim?: Aim }) {
  const stats = inHours(given);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [active, setActive] = useState<number | null>(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry!.contentRect.width)));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const known = new Map(stats.buckets.map((b) => [b.start, b]));
  const slots: string[] = [];
  if (stats.from) for (let d = stats.buckets[0]?.start ?? stats.to; d <= stats.to; d = next(d, by)) slots.push(d);
  const points = slots.flatMap((start, slot) => {
    const b = known.get(start);
    return b && b.value !== null ? [{ ...b, value: b.value, slot }] : [];
  });
  if (!points.length) return <div ref={box} className="empty">{t.no_data}</div>;

  const aims = aim ? slots.map((start, slot) => ({ start, slot, value: aim.points.find((p) => p.start === start)?.value ?? 0 })) : [];
  const values = [...points, ...aims].map((p) => p.value);
  const scale = type === "bars" ? ticks(Math.min(0, ...values), Math.max(...values, 0)) : ticks(Math.min(...values), Math.max(...values));
  const [low, high] = [scale[0]!, scale.at(-1)!];
  const inner = width - PAD.left - PAD.right;
  const band = inner / slots.length;
  const x = (slot: number) =>
    type === "bars"
      ? PAD.left + band * (slot + 0.5)
      : PAD.left + (slots.length === 1 ? inner / 2 : (inner * diffDays(slots[0]!, slots[slot]!)) / diffDays(slots[0]!, slots.at(-1)!));
  const y = (v: number) => PAD.top + (HEIGHT - PAD.top - PAD.bottom) * (1 - (v - low) / (high - low || 1));
  const bar = Math.min(18, Math.max(2, band * 0.62));

  const shown = active === null ? points.at(-1)! : points[active]!;
  const hasSupposed = points.some((p) => (p.supposed ?? 0) > 0);
  const pick = (event: PointerEvent<SVGSVGElement>) => {
    const at = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const nearest = points.reduce((best, p, i) => (Math.abs(x(p.slot) - at) < Math.abs(x(points[best]!.slot) - at) ? i : best), 0);
    setActive(nearest);
  };
  const last = (slot: number) => addDays(next(slots[slot]!, by), -1);
  /** On the line of a day or a week, an event starts and ends between two points. */
  const at = (day: string) => PAD.left + Math.min(1, Math.max(0, diffDays(slots[0]!, day) / Math.max(1, diffDays(slots[0]!, type === "bars" ? addDays(last(slots.length - 1), 1) : slots.at(-1)!)))) * inner;
  const bands = slots.length < 2 ? [] : stats.events.map((e) => ({ x: at(e.start), to: at(addDays(e.end ?? stats.to, 1)) })).map((b) => ({ x: Math.min(b.x, width - PAD.right - 3), width: Math.max(3, b.to - b.x) }));
  const during = stats.events.filter((e) => covers(e, shown.start, last(shown.slot))).map((e) => e.title);
  const say = (value: number) => quantity(rounded(value), stats.unit);
  const labels = [...new Set([0, Math.floor((slots.length - 1) / 2), slots.length - 1])];

  return (
    <div ref={box} className="chart">
      <p className="readout">
        <strong>{say(shown.value).text} <small>{say(shown.value).unit}</small></strong>
        <span>
          {bucketName(shown.start, by)}
          {aims.filter((a) => a.start === shown.start).map((a) => `, ${aim!.say(a.value)}`)}
          {shown.low !== undefined && shown.high !== undefined && `, ${t.between(say(shown.low).text, say(shown.high).text)}`}
          {(shown.supposed ?? 0) > 0 && `, ${aim ? t.direction.supposed(shown.supposed!) : t.of_which_supposed(say(shown.supposed!).text)}`}
          {during.length > 0 && <i>{during.slice(0, 3).join(", ")}</i>}
        </span>
      </p>
      <svg
        width={width} height={HEIGHT} role="img" aria-label={t.chart_summary(stats.measure, points.length)}
        onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setActive(null)}
      >
        {bands.map((b, i) => <rect key={i} x={b.x} width={b.width} y={PAD.top} height={HEIGHT - PAD.top - PAD.bottom} className="life" />)}
        {scale.map((mark) => (
          <g key={mark}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(mark)} y2={y(mark)} className={mark === 0 ? "axis" : "grid"} />
            <text x={width} y={y(mark) + 4} textAnchor="end">{amount(mark)}</text>
          </g>
        ))}
        {labels.map((s) => (
          <text key={s} x={x(s)} y={HEIGHT - 4} textAnchor={labels.length === 1 ? "middle" : s === 0 ? "start" : s === slots.length - 1 ? "end" : "middle"}>
            {by === "month" && slots.length > 14 ? slots[s]!.slice(0, 4) : by === "month" ? monthName(slots[s]!).split(" ")[0] : shortDay(slots[s]!)}
          </text>
        ))}
        {type === "line" ? (
          <>
            {active !== null && <line x1={x(shown.slot)} x2={x(shown.slot)} y1={PAD.top} y2={HEIGHT - PAD.bottom} className="axis" />}
            {points.length > 1 && (
              <path
                className="area"
                d={`M${points.map((p) => `${x(p.slot)},${y(p.value)}`).join("L")}L${x(points.at(-1)!.slot)},${y(low)}L${x(points[0]!.slot)},${y(low)}z`}
              />
            )}
            <polyline className="line" points={points.map((p) => `${x(p.slot)},${y(p.value)}`).join(" ")} />
            <circle cx={x(shown.slot)} cy={y(shown.value)} r="5" className="marker" />
          </>
        ) : (
          points.map((p, i) => {
            const supposed = Math.min(p.supposed ?? 0, p.value);
            const told = p.value - supposed;
            const parts = [
              { from: 0, to: told, kind: "told" },
              { from: told, to: p.value, kind: "supposed" },
            ].filter((s) => s.to !== s.from);
            return (
              <g key={p.start} className={active === null || active === i ? "" : "dim"}>
                {parts.map((s, n) => {
                  const gap = n > 0 ? 2 : 0;
                  const [top, height] = [y(s.to), Math.max(0, y(s.from) - y(s.to) - gap)];
                  const r = n === parts.length - 1 ? Math.min(5, bar / 2, height) : 0;
                  const left = x(p.slot) - bar / 2;
                  return (
                    <path
                      key={s.kind} className={s.kind}
                      d={`M${left},${top + height}V${top + r}q0,${-r} ${r},${-r}h${bar - 2 * r}q${r},0 ${r},${r}V${top + height}z`}
                    />
                  );
                })}
              </g>
            );
          })
        )}
        {aims.length > 0 && <polyline className="aim" points={aims.map((p) => `${x(p.slot)},${y(p.value)}`).join(" ")} />}
      </svg>
      {aim && <p className="legend"><span><i className="key told" /> {aim.names.done}</span><span><i className="key aim" /> {aim.names.aim}</span>{hasSupposed && <span><i className="key supposed" /> {t.supposed}</span>}</p>}
      {!aim && type === "bars" && hasSupposed && (
        <p className="legend"><span><i className="key told" /> {t.told}</span><span><i className="key supposed" /> {t.supposed}</span></p>
      )}
      {bands.length > 0 && <p className="legend"><span><i className="key life" /> {t.events.meanwhile}</span></p>}
      <Basis stats={stats} />
      <details>
        <summary>{t.figures}</summary>
        <table>
          <tbody>
            {[...points].reverse().map((p) => (
              <tr key={p.start}><td>{bucketName(p.start, by)}</td><td>{say(p.value).text} {say(p.value).unit}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** Says what the figure rests on, whenever part of it is supposed or incomplete. */
export function Basis({ stats }: { stats: StatsResult }) {
  const { days_incomplete: partial, days_supposed: supposed } = stats;
  const notes = [
    // Sums already say how much of them is supposed.
    stats.supposed === undefined && supposed > 0 && t.days_supposed(supposed, stats.days),
    partial > 0 && stats.incomplete_counted && t.days_partial_counted(partial),
    partial > 0 && !stats.incomplete_counted && t.days_partial_left_out(stats.days, partial),
  ].filter(Boolean);
  return notes.length ? <p className="note">{notes.join(" ")}</p> : null;
}
