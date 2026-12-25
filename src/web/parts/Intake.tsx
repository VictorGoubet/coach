import { type PointerEvent, type ReactNode, useState } from "react";
import type { Eaten, NutritionDay, Range } from "../../server/page/nutrition.ts";
import { amount, capital, measureName, rounded, shortDay } from "../lib/client.ts";
import { t } from "../lib/language.ts";

/** An estimate to the nearest calorie would lie. */
export const about = (n: number) => amount(Math.abs(n) >= 200 ? Math.round(n / 10) * 10 : rounded(Math.round(n)));
export const wanted = ({ min, max }: Range, unit: string) => `${max === null ? t.nutrition.at_least(`${about(min)} ${unit}`) : min < max ? `${t.range(about(min), about(max))} ${unit}` : `${about(min)} ${unit}`}`;

const WIDTH = 340;
const mean = (values: number[]) => values.reduce((a, x) => a + x, 0) / values.length;
const middle = ({ low, high }: { low: number; high: number }) => (low + high) / 2;
/** Below this share, two estimates are the same. */
const SAME = 0.07;

/** Where the finger is, among so many days. */
const useDay = (count: number) => {
  const [active, setActive] = useState<number | null>(null);
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setActive(Math.min(count - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * count))));
  };
  return [active, { onPointerMove: pick, onPointerDown: pick, onPointerLeave: () => setActive(null) }] as const;
};

const Key = ({ kind, children }: { kind: string; children: ReactNode }) => <span><i className={`key ${kind}`} /> {children}</span>;

/** Day by day, what was eaten next to what was burned, and to the target when there is one. */
export function EnergyBalance({ days, eaten, quiet }: { days: NutritionDay[]; eaten: Eaten; quiet: boolean }) {
  const height = 150;
  const [active, over] = useDay(days.length);
  const of = (d: NutritionDay) => eaten.days[d.day];
  const whole = days.filter((d) => d.complete && of(d));
  const both = days.filter((d) => d.complete && d.burned && of(d));
  const { target } = eaten;
  const top = Math.max(1, target?.max ?? target?.min ?? 0, ...days.flatMap((d) => [of(d)?.value ?? 0, d.burned?.high ?? 0])) * 1.05;
  const band = WIDTH / days.length;
  const bar = Math.min(14, band * 0.6);
  const y = (n: number) => height * (1 - n / top);
  const unit = eaten.measure.unit;
  const shown = active === null ? null : days[active]!;
  const spent = days.flatMap((d, i) => (d.burned ? [{ i, ...d.burned }] : []));
  const [ate, used] = both.length ? [mean(both.map((d) => of(d)!.value)), mean(both.map((d) => middle(d.burned!)))] : [0, 0];
  return (
    <section>
      <p className="says">
        {shown ? (
          <>{shortDay(shown.day)}{" : "}{[of(shown) ? `${t.nutrition.eaten.toLowerCase()} ${about(of(shown)!.value)} ${unit}` : t.nutrition.none.toLowerCase(), shown.burned && `${t.nutrition.burned.toLowerCase()} ${shown.burned.low < shown.burned.high ? t.range(about(shown.burned.low), about(shown.burned.high)) : about(shown.burned.low)} ${unit}`].filter(Boolean).join(", ")}</>
        ) : target && whole.length ? (
          <>{t.nutrition.toward(`${about(mean(whole.map((d) => of(d)!.value)))} ${unit}`)}{", "}<b>{t.nutrition.aim(wanted(target, unit))}.</b></>
        ) : both.length ? (
          <>{t.nutrition.versus(`${about(ate)} ${unit}`, `${about(used)} ${unit}`)}{", "}<b>{Math.abs(ate - used) < SAME * used ? t.nutrition.even : t.nutrition.gap(`${about(Math.abs(ate - used))} ${unit}`, ate > used)}</b></>
        ) : t.nutrition.no_average}
      </p>
      <svg className="intake-chart" viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-label={t.nutrition.energy} {...over}>
        {target && <rect x="0" width={WIDTH} y={y(target.max ?? target.min)} height={y(target.min) - y(target.max ?? target.min)} className="target" />}
        {days.map((d, i) => {
          const value = of(d)?.value;
          return value ? <rect key={d.day} x={(i + 0.5) * band - bar / 2} width={bar} y={y(value)} height={height - y(value)} rx="2.5" className={`${d.complete ? "told" : "supposed"}${active === null || active === i ? "" : " dim"}`} /> : null;
        })}
        {spent.map(({ i, low, high }) => low < high && <rect key={i} x={i * band} width={band} y={y(high)} height={y(low) - y(high)} className="usual" />)}
        {target && [target.min, target.max ?? target.min].map((n, i) => <line key={i} x1="0" x2={WIDTH} y1={y(n)} y2={y(n)} className="bound" />)}
        <path className="spent" d={spent.map((s, n) => `${n && spent[n - 1]!.i === s.i - 1 ? "L" : "M"}${s.i * band},${y(middle(s))}H${(s.i + 1) * band}`).join("")} />
      </svg>
      <p className="axis-days"><span>{shortDay(days[0]!.day)}</span><span>{shortDay(days.at(-1)!.day)}</span></p>
      <p className="legend balance-key">
        <Key kind="told">{t.nutrition.eaten}</Key>
        {days.some((d) => !d.complete && of(d)) && <Key kind="supposed">{t.nutrition.part}</Key>}
        {target && <Key kind="target">{capital(t.nutrition.aim(wanted(target, unit)))}</Key>}
        {spent.length > 0 && <Key kind="spent">{t.nutrition.burned}</Key>}
      </p>
      {!target && !quiet && <p className="note">{t.nutrition.no_target}</p>}
      <p className="note">{t.nutrition.energy_note}</p>
    </section>
  );
}

/** One small curve for each thing a meal is made of, each on its own scale. */
export function Curves({ days, figures }: { days: NutritionDay[]; figures: Eaten[] }) {
  return (
    <section>
      <div className="curves">{figures.map((f) => <Curve key={f.measure.id} days={days} figure={f} />)}</div>
      <p className="note">{t.nutrition.curves_note}</p>
    </section>
  );
}

function Curve({ days, figure: { measure, usual, days: eaten } }: { days: NutritionDay[]; figure: Eaten }) {
  const [width, height] = [160, 64];
  const [active, over] = useDay(days.length);
  const points = days.flatMap((d, i) => (eaten[d.day] ? [{ i, day: d.day, complete: d.complete, value: eaten[d.day]!.value }] : []));
  const whole = points.filter((p) => p.complete);
  const top = Math.max(1, usual?.max ?? (usual?.min ?? 0) * 1.3, ...points.map((p) => p.value)) * 1.08;
  const x = (i: number) => 4 + ((width - 8) * i) / (days.length - 1);
  const y = (n: number) => 4 + (height - 8) * (1 - n / top);
  const near = active === null || !points.length ? null : points.reduce((a, p) => (Math.abs(p.i - active) < Math.abs(a.i - active) ? p : a));
  const value = near?.value ?? (whole.length ? mean(whole.map((p) => p.value)) : null);
  return (
    <div>
      <p><span>{measureName({ ...measure, key: null })}</span><b>{value === null ? "–" : about(value)} <small>{near ? measure.unit : `${measure.unit}${t.nutrition.a_day}`}</small></b></p>
      <svg className="intake-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={measureName({ ...measure, key: null })} {...over}>
        {usual && <rect x="0" width={width} y={y(usual.max ?? top)} height={y(usual.min) - y(usual.max ?? top)} rx="4" className="usual" />}
        <polyline className="line" points={whole.map((p) => `${x(p.i)},${y(p.value)}`).join(" ")} />
        {points.map((p) => (p.complete ? whole.length === 1 || p === near : true) && <circle key={p.i} cx={x(p.i)} cy={y(p.value)} r={p === near ? 4 : 2.2} className={p.complete ? "full" : "hollow"} />)}
      </svg>
      <p className="note">{near ? shortDay(near.day) : usual ? wanted(usual, measure.unit) : ""}</p>
    </div>
  );
}
