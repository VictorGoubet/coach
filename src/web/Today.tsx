import { useEffect, useState } from "react";
import type { PageData, ResolvedView } from "../server/page.ts";
import type { SourceStatus } from "../server/sources/index.ts";
import type { Carded, Planned } from "../server/store.ts";
import { addDays, weekStart } from "../server/time.ts";
import { Basis, Chart } from "./Chart.tsx";
import { amount, api, capital, dayMonth, spoken, useApi, weekday, weekdayDay, weekdayLetter } from "./client.ts";
import { Dot, Legend, Ring } from "./State.tsx";
import { t } from "./language.ts";
import { Text } from "./Text.tsx";
import { WatchCard } from "./Watch.tsx";

/** "- Bench press: 4 × 8" reads best as a name and what to do, side by side. */
function Plan({ content }: { content: string }) {
  const rows = content.split("\n").filter((l) => l.trim()).map((l) => l.match(/^\s*[-*]\s+(.{1,60}?)\s*:\s+(.+)$/));
  if (!rows.length || !rows.every((r) => r !== null)) return <Text>{content}</Text>;
  return <dl>{rows.map((r, i) => <div key={i}><dt>{r[1]!.replaceAll("**", "")}</dt><dd>{r[2]!.replaceAll("**", "")}</dd></div>)}</dl>;
}

function Session({ planned }: { planned: Planned }) {
  return (
    <article>
      <p className="state"><Dot state={planned.state} /> {[capital(t.states[planned.state]), planned.time].filter(Boolean).join(" · ")}</p>
      <h2>{planned.title}</h2>
      {planned.content && <Plan content={planned.content} />}
    </article>
  );
}

function Done({ entry }: { entry: Carded }) {
  return (
    <article>
      <p className="state">{[capital(entry.type), entry.time].filter(Boolean).join(" · ")}</p>
      <h2>{entry.title}</h2>
      {entry.card.length > 0 && <p className="figures-line">{entry.card.map(spoken).join(" · ")}</p>}
    </article>
  );
}

const dayName = (day: string, today: string) =>
  ({ [today]: t.today, [addDays(today, 1)]: t.tomorrow, [addDays(today, -1)]: t.yesterday })[day] ?? capital(weekday(day));

export function Today() {
  const { data, error, reload } = useApi<PageData>("page");
  const [chosen, setChosen] = useState<string | null>(null);
  const freshness = (sources: SourceStatus[]) => sources.map((s) => s.last_ok).join();
  const filling = data?.sources.some((s) => s.history_from) ?? false;
  const synced = data?.sources.some((s) => s.connected) ? freshness(data.sources) : undefined;
  useEffect(() => {
    if (synced === undefined) return;
    // The page shows what it knows at once, then again if a source has more, and goes on while the past is coming in.
    const sync = () => api<SourceStatus[]>("sources/sync", { method: "POST" }).then((s) => freshness(s) !== synced && reload(), () => {});
    void sync();
    if (!filling) return;
    const timer = setInterval(sync, 125_000);
    return () => clearInterval(timer);
  }, [synced, filling, reload]);
  if (!data) return <p className="empty">{error ?? t.loading}</p>;
  const shown = data.week.find((d) => d.day === chosen) ?? data.week.find((d) => d.day === data.today)!;
  // What answers a planned item already shows with it.
  const extra = shown.entries.filter((e) => !shown.planned.some((p) => p.id === e.planned_id));
  const watch = shown.watch ?? (shown.day === data.today ? data.watch : null);
  const week = data.week.flatMap((d) => d.planned).concat(data.this_week);
  // Meals and the like have no "done": only what silence confirms makes the week's count.
  const sessions = week.filter((p) => p.silence === "done");
  const [told, supposed] = (["confirmed", "supposed"] as const).map((s) => sessions.filter((p) => p.state === s).length) as [number, number];
  return (
    <>
      <header>
        <p>{capital(dayMonth(shown.day))}</p>
        <h1>{dayName(shown.day, data.today)}</h1>
      </header>
      {error && <p className="alert">{error}</p>}

      <div className="week">
        {data.week.map(({ day, planned, entries }) => (
          <button
            key={day} onClick={() => setChosen(day)} aria-pressed={day === shown.day} aria-current={day === data.today ? "date" : undefined}
            aria-label={`${weekdayDay(day)}, ${[...planned.map((p) => `${p.title} ${t.states[p.state]}`), ...entries.map((e) => e.title)].join(", ") || t.nothing_planned}`}
          >
            <span>{weekdayLetter(day)}</span>
            <b>{Number(day.slice(8))}</b>
            <i>{planned.slice(0, 3).map((p) => <Dot key={p.id} state={p.state} />)}{!planned.length && entries.slice(0, 3).map((e) => <Dot key={e.id} state="confirmed" />)}</i>
          </button>
        ))}
      </div>

      <section className="hero" key={shown.day}>
        {shown.planned.map((p) => <Session key={p.id} planned={p} />)}
        {extra.map((e) => <Done key={e.id} entry={e} />)}
        {!shown.planned.length && !extra.length && <article><h2>{shown.day < data.today ? t.nothing_noted : t.nothing_planned}</h2></article>}
      </section>

      <section className="rows">
        {sessions.length > 0 && (
          <div>
            <Ring told={told} supposed={supposed} total={sessions.length} />
            <p><b className="count">{t.count_of(told + supposed, sessions.length)}</b><span className="note">{t.sessions_this_week(sessions.length, supposed)}</span></p>
          </div>
        )}
        {data.this_week.map((p) => (
          <div key={p.id}><Dot state={p.state} /><p><b>{p.title}</b><span className="note">{capital(t.states[p.state])}{p.state === "planned" && `, ${t.any_time_until(weekday(p.end))}`}</span></p></div>
        ))}
        {shown.day === data.today && (
          <div><p><span className="note">{t.tomorrow}</span><b>{data.planned_tomorrow.map((p) => p.title).join(", ") || t.nothing_planned}</b></p></div>
        )}
      </section>

      {watch && <WatchCard watch={watch} today={data.today} />}

      <div className="views">
        {data.views.map((v, i) => {
          // Figures go two by two. One left alone takes the whole width.
          let before = 0;
          while (data.views[i - before - 1]?.type === "number") before++;
          const small = v.type === "number" && (before % 2 === 1 || data.views[i + 1]?.type === "number");
          return (
            <section key={v.id} className={small ? "small" : undefined}>
              <h3>{v.title}</h3>
              <ViewBody view={v} />
            </section>
          );
        })}
      </div>
      {!data.views.length && !week.length && (
        <section><h3>{t.start_title}</h3><p>{t.start_body}</p></section>
      )}
    </>
  );
}

function ViewBody({ view }: { view: ResolvedView }) {
  switch (view.type) {
    case "line":
    case "bars":
      return <Chart type={view.type} by={view.by} stats={view.stats} />;
    case "number": {
      const { value, unit, supposed } = view.stats;
      const change = value !== null && view.previous !== null ? value - view.previous : null;
      return (
        <>
          <p className="figure">{value === null ? "–" : amount(value)} <small>{unit}</small></p>
          <p className="note">
            {t.last_days(view.days)}
            {(supposed ?? 0) > 0 && `, ${t.of_which_supposed(`${amount(supposed!)} ${unit}`.trimEnd())}`}
            {change !== null && `, ${change === 0 ? t.same_as_before : t.versus_before(`${change > 0 ? "+" : "−"}${amount(Math.abs(change))}`)}`}
          </p>
          <Basis stats={view.stats} />
        </>
      );
    }
    case "calendar": {
      const weeks: string[] = [];
      for (let d = weekStart(view.from); d <= view.to; d = addDays(d, 7)) weeks.push(d);
      const visible = view.planned.filter((p) => p.state !== "cancelled");
      return (
        <>
          <div className="days">
            {Array.from({ length: 7 }, (_, i) => <span key={i}>{weekdayLetter(addDays(weeks[0]!, i))}</span>)}
            {weeks.flatMap((monday) =>
              Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((day) => (
                <div key={day} title={weekdayDay(day)}>
                  {visible.filter((p) => p.end === day).map((p) => <Dot key={p.id} state={p.state} />)}
                  {!visible.some((p) => p.end === day) && <i />}
                </div>
              )),
            )}
          </div>
          <Legend planned={visible} />
        </>
      );
    }
    case "list":
      return (
        <ul className="plain">
          {view.items.map((item, i) => <li key={i}>{item}</li>)}
          {view.entries.map((e) => <li key={`e${e.id}`}><span className="note">{weekdayDay(e.day)}</span> {e.title}</li>)}
          {!view.items.length && !view.entries.length && <li className="note">{t.nothing_yet}</li>}
        </ul>
      );
    case "text":
      return <Text>{view.body}</Text>;
    case "error":
      return <p className="note">{t.view_broken}</p>;
  }
}
