import { useEffect, useState } from "react";
import type { PageData } from "../server/page.ts";
import type { SourceStatus } from "../server/sources/index.ts";
import type { Carded, Planned } from "../server/store.ts";
import { addDays } from "../server/time.ts";
import { api, capital, dayMonth, spoken, useApi, weekday, weekdayDay, weekdayLetter } from "./client.ts";
import { Direction } from "./Direction.tsx";
import { Going, Next } from "./Events.tsx";
import { Icon } from "./Icon.tsx";
import { Plan } from "./Plan.tsx";
import { SayActions, Tick, useSaid } from "./Session.tsx";
import { Dot, Ring } from "./State.tsx";
import { t } from "./language.ts";
import { Views } from "./Views.tsx";
import { WatchCard } from "./Watch.tsx";

/** Nobody waits for an optional session: until it is done, it is only possible. */
const said = ({ silence, state }: Planned) => (silence === "optional" && (state === "planned" || state === "unknown") ? t.program.optional : capital(t.states[state]));

type Say = ReturnType<typeof useSaid>["say"];

function Session({ planned, today, say }: { planned: Planned; today: string; say: Say }) {
  const size = planned.exercises.length;
  return (
    <article>
      <p className="state"><Dot state={planned.state} /> {[said(planned), planned.time, planned.duration].filter(Boolean).join(" · ")}</p>
      <h2>{planned.title}</h2>
      {size > 4 ? planned.aim && <p className="note">{planned.aim}</p> : <Plan content={planned.content} exercises={planned.exercises} />}
      <SayActions planned={planned} today={today} say={say} />
      {(size > 0 || planned.content) && <a className="open" href={`#planned-${planned.id}`}>{t.session.see}{size > 1 && <small>{t.session.size(size)}</small>}<Icon name="next" /></a>}
    </article>
  );
}

/** The words alone: how they are laid out is for the activity itself. */
const plain = (text: string) => text.replace(/[*_#`]+/g, "").replace(/\s*\n+\s*(- )?/g, " · ").trim();

function Done({ entry }: { entry: Carded }) {
  return (
    <article>
      <p className="state">{[capital(entry.type), entry.time].filter(Boolean).join(" · ")}</p>
      <h2>{entry.title}</h2>
      {entry.card.length > 0 && <p className="figures-line">{entry.card.map(spoken).join(" · ")}</p>}
      {entry.text && <p className="said">{plain(entry.text)}</p>}
    </article>
  );
}

const dayName = (day: string, today: string) =>
  ({ [today]: t.today, [addDays(today, 1)]: t.tomorrow, [addDays(today, -1)]: t.yesterday })[day] ?? capital(weekday(day));

export function Today() {
  const { data, error, reload } = useApi<PageData>("page");
  const { say, error: refused } = useSaid(reload);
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
  // Meals have no "done", and an optional session only counts once done.
  const sessions = week.filter((p) => (p.silence === "done" && p.state !== "paused") || (p.silence === "optional" && p.state === "confirmed"));
  const [told, supposed] = (["confirmed", "supposed"] as const).map((s) => sessions.filter((p) => p.state === s).length) as [number, number];
  return (
    <>
      <header>
        <p>{capital(dayMonth(shown.day))}</p>
        <h1>{dayName(shown.day, data.today)}</h1>
      </header>
      {(error ?? refused) && <p className="alert">{error ?? refused}</p>}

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

      {shown.day === data.today && <Direction />}
      <Going events={data.events} day={shown.day} />

      <section className="hero" key={shown.day}>
        {shown.planned.map((p) => <Session key={p.id} planned={p} today={data.today} say={say} />)}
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
          <div key={p.id}>
            <a href={`#planned-${p.id}`}><Dot state={p.state} /><p><b>{p.title}</b><span className="note">{said(p)}{p.state === "planned" && `, ${t.any_time_until(weekday(p.end))}`}</span></p></a>
            <Tick planned={p} today={data.today} say={say} />
          </div>
        ))}
        {shown.day === data.today && (
          <div><p><span className="note">{t.tomorrow}</span><b>{data.planned_tomorrow.map((p) => p.title).join(", ") || t.nothing_planned}</b></p></div>
        )}
        {shown.day === data.today && <Next events={data.events} today={data.today} />}
      </section>

      {watch && <WatchCard watch={watch} today={data.today} />}

      <Views views={data.views} />
      {!data.views.length && !week.length && (
        <section><h3>{t.start_title}</h3><p>{t.start_body}</p></section>
      )}
    </>
  );
}
