import { useState } from "react";
import type { StatsResult } from "../server/stats.ts";
import type { Trend } from "../server/trends.ts";
import { Chart } from "./Chart.tsx";
import { amount, capital, measureName, quantity, rounded, useApi } from "./client.ts";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";

const PERIODS = [28, 90, 365, 3650];
const SHOWN = 12;

/** Every figure there is, whoever gave it: nothing here knows a sport or a source. */
export function Trends() {
  const [days, setDays] = useState(90);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Trend | null>(null);
  const { data, error } = useApi<Trend[]>(`trends?days=${days}`);
  const periods = (
    <div className="segments" role="group">
      {PERIODS.map((p) => <button key={p} aria-pressed={p === days} onClick={() => setDays(p)}>{t.trends.period[p]}</button>)}
    </div>
  );
  if (open) return <Detail trend={open} days={days} periods={periods} back={t.tabs.trends} onClose={() => setOpen(null)} />;
  const shown = all ? data : data?.slice(0, SHOWN);
  return (
    <>
      <header><h1>{t.tabs.trends}</h1></header>
      {periods}
      {error && <p className="alert">{error}</p>}
      {!data && !error && <p className="empty">{t.loading}</p>}
      {data?.length === 0 && <p className="empty">{t.trends.empty}</p>}
      {shown && <Cards trends={shown} onOpen={(trend) => (setOpen(trend), scrollTo(0, 0))} />}
      {data && data.length > SHOWN && !all && <button className="wide" onClick={() => setAll(true)}>{t.trends.more(data.length - SHOWN)}</button>}
      {data && data.length > 0 && <p className="note">{t.trends.explain}</p>}
    </>
  );
}

export function Cards({ trends, onOpen }: { trends: Trend[]; onOpen: (trend: Trend) => void }) {
  return (
    <div className="cards">
      {trends.map((trend) => (
        <button key={trend.id} onClick={() => onOpen(trend)}>
          <span className="name">{measureName(trend, true)}</span>
          <Figure trend={trend} />
          <Spark trend={trend} />
        </button>
      ))}
    </div>
  );
}

function Figure({ trend: { value, unit, agg, previous, unreliable } }: { trend: Trend }) {
  if (value === null) return null;
  const shown = quantity(rounded(value), unit);
  const long = shown.unit.length > 5;
  const change = previous ? ((value - previous) / Math.abs(previous)) * 100 : 0;
  const how = agg === "sum" ? t.trends.total : agg === "max" || agg === "min" ? t.trends.best : t.trends.average;
  const move = Math.abs(change) >= 1 && Math.abs(change) < 1000 && `${change > 0 ? "+" : "−"}${amount(Math.round(Math.abs(change)))}\u00a0%`;
  return (
    <>
      <b>{shown.text} {!long && shown.unit && <small>{shown.unit}</small>}</b>
      <span className="note">{unreliable ? t.watch.unreliable : [long && shown.unit, how, !long && move].filter(Boolean).join(" · ")}</span>
    </>
  );
}

/** Only the shape: the figures are one tap away. */
function Spark({ trend: { points, agg } }: { trend: Trend }) {
  const [W, H] = [120, 34];
  const at = points.map((p) => Date.parse(p.start));
  const values = points.map((p) => p.value);
  const [low, high] = [agg === "sum" ? 0 : Math.min(...values), Math.max(...values)];
  const x = (i: number) => (at.length > 1 ? 3 + ((W - 6) * (at[i]! - at[0]!)) / (at.at(-1)! - at[0]! || 1) : W / 2);
  const y = (v: number) => (high === low ? H / 2 : H - 3 - ((H - 6) * (v - low)) / (high - low));
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      {agg === "sum"
        ? values.map((v, i) => <line key={i} x1={x(i)} x2={x(i)} y1={H} y2={y(v)} />)
        : <polyline points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />}
    </svg>
  );
}

export function Detail({ trend, days, periods, back, onClose }: { trend: Trend; days: number; periods?: React.ReactNode; back: string; onClose: () => void }) {
  const { data, error } = useApi<Trend & { stats: StatsResult }>(`trends/${trend.id}?days=${days}`);
  return (
    <>
      <button className="back" onClick={onClose}><Icon name="back" />{back}</button>
      <header><h1>{capital(measureName(trend))}</h1></header>
      {periods}
      {error && <p className="alert">{error}</p>}
      {!data && !error && <p className="empty">{t.loading}</p>}
      {data && (
        <>
          {data.value !== null && <section className="figures"><Figure trend={data} /></section>}
          <section className="with-figures"><Chart key={days} type={data.agg === "sum" ? "bars" : "line"} by={data.by} stats={data.stats} /></section>
        </>
      )}
    </>
  );
}
