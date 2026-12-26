import { type ReactNode, useState } from "react";
import type { Evolution as Found, Plan } from "../../server/progress/evolution.ts";
import type { StatsResult } from "../../server/progress/stats.ts";
import type { Trend } from "../../server/progress/trends.ts";
import { amount, capital, measureName, quantity, rounded, spoken, subjectName, useApi, useKept } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Chart } from "../parts/Chart.tsx";
import { Views } from "../parts/Views.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Waiting } from "../ui/State.tsx";
import { Correctable } from "./Known.tsx";
import { History } from "./History.tsx";

const PERIODS = [28, 90, 365, 3650];
const SHOWN = 12;
/** From how many subjects a measure becomes a list. */
const FAMILY = 3;
const LISTED = 6;
/** Not the name of an activity. */
const HEALTH = "#health";

/** What happened: how it moves, and one by one. The same filter serves both. */
export function Stats({ journal }: { journal: boolean }) {
  const [filter, setFilter] = useKept("trends", "");
  const top = (
    <>
      <header><h1>{t.tabs.trends}</h1></header>
      <div className="segments" role="group">
        <a href="#trends" aria-current={!journal}>{t.trends.evolution}</a>
        <a href="#history" aria-current={journal}>{t.trends.journal}</a>
      </div>
    </>
  );
  return journal ? <History top={top} type={filter === HEALTH ? "" : filter} setType={setFilter} /> : <Evolution top={top} filter={filter} setFilter={setFilter} />;
}

/** Every figure there is, whoever gave it: nothing here knows a sport or a source. */
function Evolution({ top, filter, setFilter }: { top: ReactNode; filter: string; setFilter: (filter: string) => void }) {
  const [days, setDays] = useState(90);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Trend | null>(null);
  const { data, error, reload } = useApi<Found>(`evolution?${new URLSearchParams({ days: String(days), ...(filter === HEALTH ? { health: "" } : filter ? { type: filter } : {}) })}`);
  const periods = (
    <div className="segments slim" role="group">
      {PERIODS.map((p) => <button key={p} aria-pressed={p === days} onClick={() => setDays(p)}>{t.trends.period[p]}</button>)}
    </div>
  );
  if (open) return <Detail trend={open} type={filter === HEALTH ? "" : filter} days={days} periods={periods} onClose={() => setOpen(null)} />;
  const chips = [["", t.all], ...(data?.health ? [[HEALTH, t.trends.health]] : []), ...(data && data.types.length > 1 ? data.types.map((x) => [x.type, capital(x.type)]) : [])] as [string, string][];
  // One name for many subjects reads as one list: the muscles of a gym, the strokes of a swimmer.
  const families = [...Map.groupBy(data?.trends ?? [], (x) => x.name)].map(([, found]) => found).filter((found) => found.length >= FAMILY);
  const alone = (data?.trends ?? []).filter((x) => !families.some((found) => found.includes(x)));
  const shown = all ? alone : alone.slice(0, SHOWN);
  const show = (trend: Trend) => (setOpen(trend), scrollTo(0, 0));
  return (
    <>
      {top}
      {chips.length > 1 && <div className="chips">{chips.map(([id, name]) => <button key={id} aria-pressed={id === filter} onClick={() => (setFilter(id), setAll(false))}>{name}</button>)}</div>}
      {periods}
      <Waiting data={data} error={error} />
      {data && (
        <>
          {data.totals && data.totals.sessions > 0 && (
            <section className="chosen">
              <p><b>{amount(data.totals.sessions)}</b><span>{t.trends.sessions(data.totals.sessions)}</span></p>
              <p><b>{amount(data.totals.per_week)}</b><span>{t.trends.per_week}</span></p>
            </section>
          )}
          {data.look_back && (data.look_back.doc || data.look_back.due) && (
            <section className="word">
              <h3>{t.me.word}</h3>
              {data.look_back.doc ? <Correctable key={data.look_back.doc.id} doc={data.look_back.doc} onChange={reload} brief /> : <p className="note">{t.trends.to_come}</p>}
            </section>
          )}
          {data.plan && <Planned key={days} plan={data.plan} />}
          {data.views.length > 0 && <><h2 className="group">{t.trends.chosen}</h2><Views views={data.views} /></>}
          {data.views.length > 0 && data.trends.length > 0 && <h2 className="group">{t.trends.rest}</h2>}
          <Cards trends={shown} type={filter} onOpen={show} />
          {alone.length > SHOWN && !all && <button className="wide" onClick={() => setAll(true)}>{t.trends.more(alone.length - SHOWN)}</button>}
          {families.map((found) => <Family key={found[0]!.name} trends={found} onOpen={show} />)}
          {!data.trends.length && !data.views.length && <p className="empty">{t.trends.empty}</p>}
        </>
      )}
    </>
  );
}

/** The sessions done, against those planned. */
function Planned({ plan: { by, points } }: { plan: Plan }) {
  const supposed = points.reduce((sum, p) => sum + p.supposed, 0);
  const stats: StatsResult = {
    measure: t.program.planned_and_done, unit: "", from: points[0]!.start, to: points.at(-1)!.start, value: null, days: points.length, trend_per_week: null,
    days_supposed: 0, days_incomplete: 0, incomplete_counted: false, events: [], days_unknown: null, supposed,
    buckets: points.map((p) => ({ start: p.start, value: p.done, supposed: p.supposed, days: 1 })),
  };
  return (
    <section className="with-figures">
      <h3>{t.program.planned_and_done}</h3>
      <Chart type="bars" by={by} stats={stats} aim={points.map((p) => ({ start: p.start, value: p.planned }))} />
    </section>
  );
}

/** The subjects of one measure, side by side. */
function Family({ trends, onOpen }: { trends: Trend[]; onOpen: (trend: Trend) => void }) {
  const [all, setAll] = useState(false);
  const sorted = trends.toSorted((a, b) => b.value! - a.value!);
  const top = sorted[0]!;
  return (
    <section className="family">
      <h3>{measureName({ ...top, subject: null })}</h3>
      {trends.some((x) => x.guessed) && <p className="note">{t.watch.guessed}</p>}
      {(all ? sorted : sorted.slice(0, LISTED)).map((x) => (
        <button key={x.id} onClick={() => onOpen(x)}>
          <span>{x.subject === null ? t.all : capital(subjectName(x))}</span>
          <b>{spoken({ value: x.value!, unit: x.unit })}</b>
          <progress max={Math.max(top.value!, 1e-9)} value={x.value!} aria-hidden="true" />
        </button>
      ))}
      {!all && sorted.length > LISTED && <button className="inline" onClick={() => setAll(true)}>{t.trends.more(sorted.length - LISTED)}</button>}
    </section>
  );
}

/** Among runs, a distance needs no reminder that it is about running. */
const within = (trend: Trend, type: string): Trend => (type && trend.subject?.toLowerCase() === type.toLowerCase() ? { ...trend, subject: null } : trend);

function Cards({ trends, type, onOpen }: { trends: Trend[]; type: string; onOpen: (trend: Trend) => void }) {
  return (
    <div className="cards">
      {trends.map((trend) => (
        <button key={trend.id} onClick={() => onOpen(trend)}>
          <span className="name">{measureName(within(trend, type), true)}</span>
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

function Detail({ trend, type, days, periods, onClose }: { trend: Trend; type: string; days: number; periods: ReactNode; onClose: () => void }) {
  const { data, error } = useApi<Trend & { stats: StatsResult }>(`trends/${trend.id}?${new URLSearchParams({ days: String(days), ...(type ? { type } : {}) })}`);
  return (
    <>
      <button className="back" onClick={onClose}><Icon name="back" />{t.tabs.trends}</button>
      <header><h1>{capital(measureName(within(trend, type)))}</h1></header>
      {periods}
      <Waiting data={data} error={error} />
      {data && (
        <>
          {data.value !== null && <section className="figures"><Figure trend={data} />{data.guessed && <span className="note">{t.watch.guessed}</span>}</section>}
          <section className="with-figures"><Chart key={days} type={data.agg === "sum" ? "bars" : "line"} by={data.by} stats={data.stats} /></section>
        </>
      )}
    </>
  );
}
