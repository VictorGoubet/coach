import { useEffect, useState } from "react";
import type { GarminStatus } from "../server/garmin.ts";
import type { PageData, ResolvedView } from "../server/page.ts";
import type { Planned } from "../server/store.ts";
import { addDays, weekStart } from "../server/time.ts";
import { Basis, Chart } from "./Chart.tsx";
import { amount, api, capital, dayMonth, useApi, weekday, weekdayDay } from "./client.ts";
import { Dot, Legend, Ring, STATE_LABEL } from "./State.tsx";
import { Text } from "./Text.tsx";
import { WatchCard } from "./Watch.tsx";

const LETTERS = ["L", "M", "M", "J", "V", "S", "D"];

/** "- Développé couché : 4 × 8" reads best as a name and what to do, side by side. */
function Plan({ content }: { content: string }) {
  const rows = content.split("\n").filter((l) => l.trim()).map((l) => l.match(/^\s*[-*]\s+(.{1,60}?)\s*:\s+(.+)$/));
  if (!rows.length || !rows.every((r) => r !== null)) return <Text>{content}</Text>;
  return <dl>{rows.map((r, i) => <div key={i}><dt>{r[1]!.replaceAll("**", "")}</dt><dd>{r[2]!.replaceAll("**", "")}</dd></div>)}</dl>;
}

function Session({ planned }: { planned: Planned }) {
  return (
    <article>
      <p className="state"><Dot state={planned.state} /> {[capital(STATE_LABEL[planned.state]), planned.time].filter(Boolean).join(" · ")}</p>
      <h2>{planned.title}</h2>
      {planned.content && <Plan content={planned.content} />}
    </article>
  );
}

const dayName = (day: string, today: string) =>
  ({ [today]: "Aujourd'hui", [addDays(today, 1)]: "Demain", [addDays(today, -1)]: "Hier" })[day] ?? capital(weekday(day));

export function Today() {
  const { data, error, reload } = useApi<PageData>("page");
  const [chosen, setChosen] = useState<string | null>(null);
  const synced = data?.garmin.connected ? data.garmin.last_ok : undefined;
  useEffect(() => {
    // The page shows what it knows at once, then again if the watch has more.
    if (synced !== undefined) api<GarminStatus>("garmin/sync", { method: "POST" }).then((s) => s.last_ok !== synced && reload(), () => {});
  }, [synced, reload]);
  if (!data) return <p className="empty">{error ?? "Chargement…"}</p>;
  const shown = data.week.find((d) => d.day === chosen) ?? data.week.find((d) => d.day === data.today)!;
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
        {data.week.map(({ day, planned }, i) => (
          <button
            key={day} onClick={() => setChosen(day)} aria-pressed={day === shown.day} aria-current={day === data.today ? "date" : undefined}
            aria-label={`${weekdayDay(day)}, ${planned.map((p) => `${p.title} ${STATE_LABEL[p.state]}`).join(", ") || "rien de prévu"}`}
          >
            <span>{LETTERS[i]}</span>
            <b>{Number(day.slice(8))}</b>
            <i>{planned.slice(0, 3).map((p) => <Dot key={p.id} state={p.state} />)}</i>
          </button>
        ))}
      </div>

      <section className="hero" key={shown.day}>
        {shown.planned.map((p) => <Session key={p.id} planned={p} />)}
        {!shown.planned.length && <article><h2>Rien de prévu</h2></article>}
      </section>

      <section className="rows">
        {sessions.length > 0 && (
          <div>
            <Ring told={told} supposed={supposed} total={sessions.length} />
            <p><b className="count">{told + supposed} sur {sessions.length}</b><span className="note">séances cette semaine{supposed > 0 && `, dont ${supposed} supposée${supposed > 1 ? "s" : ""}`}</span></p>
          </div>
        )}
        {data.this_week.map((p) => (
          <div key={p.id}><Dot state={p.state} /><p><b>{p.title}</b><span className="note">{capital(STATE_LABEL[p.state])}{p.state === "planned" && `, quand tu veux d'ici ${weekday(p.end)}`}</span></p></div>
        ))}
        {shown.day === data.today && (
          <div><p><span className="note">Demain</span><b>{data.planned_tomorrow.map((p) => p.title).join(", ") || "Rien de prévu"}</b></p></div>
        )}
      </section>

      {data.watch && shown.day === data.today && <WatchCard watch={data.watch} today={data.today} />}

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
        <section><h3>Pour commencer</h3><p>Ouvre une discussion avec ton coach dans Claude et raconte-lui où tu en es. Ton suivi se remplira ici.</p></section>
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
            {view.days === 1 ? "Aujourd'hui" : `Sur ${view.days} jours`}
            {(supposed ?? 0) > 0 && `, dont ${amount(supposed!)} ${unit} supposés`}
            {change !== null && `, ${change === 0 ? "comme avant" : `${change > 0 ? "+" : "−"}${amount(Math.abs(change))} par rapport à avant`}`}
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
            {LETTERS.map((l, i) => <span key={i}>{l}</span>)}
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
          {!view.items.length && !view.entries.length && <li className="note">Rien pour l'instant.</li>}
        </ul>
      );
    case "text":
      return <Text>{view.body}</Text>;
    case "error":
      return <p className="note">Cette vue n'a plus ses données. Demande à ton coach de la refaire.</p>;
  }
}
