import { useEffect, useState } from "react";
import type { PageData } from "../server/page.ts";
import type { SourceStatus } from "../server/sources/index.ts";
import type { WeekItem } from "../server/session.ts";
import type { Carded } from "../server/store.ts";
import { addDays } from "../server/time.ts";
import { api, capital, dayMonth, spoken, useApi, weekday, weekdayDay, weekdayLetter } from "./client.ts";
import { Choose, type Taken, meant } from "./Choose.tsx";
import { Direction } from "./Direction.tsx";
import { Going, Next, covers } from "./Events.tsx";
import { Icon } from "./Icon.tsx";
import { Plan } from "./Plan.tsx";
import { change, linkTo } from "./Program.tsx";
import { SayActions, Tick, useSaid } from "./Session.tsx";
import { Dot, Ring } from "./State.tsx";
import { Welcome } from "./Start.tsx";
import { t } from "./language.ts";
import { Views } from "./Views.tsx";
import { WatchCard } from "./Watch.tsx";

/** Nobody waits for an optional session: until it is done, it is only possible. */
const said = (p: WeekItem) =>
  p.state === "cancelled" ? t.week.cancelled : [p.silence === "optional" && (p.state === "planned" || p.state === "unknown") ? t.program.optional : capital(t.states[p.state]), p.state !== "paused" && change(p)].filter(Boolean).join(" · ");

type Say = ReturnType<typeof useSaid>["say"];

function Session({ planned: p, today, say }: { planned: WeekItem; today: string; say: Say }) {
  const size = p.exercises.length;
  const off = p.state === "cancelled" || p.state === "paused";
  return (
    <article className={off ? "off" : undefined}>
      <p className="state"><Dot state={p.state} /> {[said(p), p.time, !off && p.duration].filter(Boolean).join(" · ")}</p>
      <h2>{p.title}</h2>
      {p.why && <p className="note">{p.why}</p>}
      {!off && p.aim && <p className="note">{p.aim}</p>}
      {!off && <Plan content={p.content} exercises={p.exercises} brief={size > 4} />}
      {p.state === "cancelled" && p.start >= today && <div className="actions say"><button onClick={() => say(p, today, null)}>{t.day.restore}</button></div>}
      {!off && <SayActions planned={p} today={today} say={say} />}
      {!off && (size > 0 || p.content) && <a className="open" href={linkTo(p)}>{t.session.see}{size > 1 && <small>{t.session.size(size)}</small>}<Icon name="next" /></a>}
    </article>
  );
}

/** The day it has in the program, when this week it takes another one. */
function Moved({ item }: { item: WeekItem }) {
  return (
    <article className="off">
      <p className="state">{t.week.moved_to(weekday(item.start))}</p>
      <h2>{item.title}</h2>
      {item.why && <p className="note">{item.why}</p>}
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
  const [taken, setTaken] = useState<Taken>(null);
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
  if (data.fresh) return <Welcome />;
  const shown = data.week.find((d) => d.day === chosen) ?? data.week.find((d) => d.day === data.today)!;
  // What answers a planned item already shows with it.
  const extra = shown.entries.filter((e) => !shown.planned.some((p) => p.id === e.planned_id));
  // Meals fill no day, and nothing is offered while life has paused everything.
  const set = shown.planned.filter((p) => p.silence !== "unknown");
  const free = shown.day === data.today && set.every((p) => p.state === "cancelled") && !data.events.some((e) => e.effect === "pause" && covers(e, data.today));
  const quiet = !set.length && !shown.moved.length;
  const inFull = free && quiet && !data.active_today && data.this_week.some((x) => meant(x, data.today));
  const choose = <Choose more={data.active_today} quiet={quiet} inFull={inFull} onTake={(before) => (setTaken(before), reload())} />;
  const putBack = () => taken && (("start" in taken) ? api("save", { method: "POST", body: { planned: [taken] } }) : api("forget", { method: "POST", body: { planned: [taken.id] } })).then(() => (setTaken(null), reload()), () => {});
  const watch = shown.watch ?? (shown.day === data.today ? data.watch : null);
  const week = data.week.flatMap((d) => d.planned).concat(data.this_week);
  // Meals have no "done", and an optional session only counts once done.
  const sessions = week.filter((p) => (p.silence === "done" && p.state !== "paused" && p.state !== "cancelled") || (p.silence === "optional" && p.state === "confirmed"));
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
            <i>{planned.slice(0, 3).map((p) => <Dot key={`${p.number} ${p.id}`} state={p.state} />)}{!planned.length && entries.slice(0, 3).map((e) => <Dot key={e.id} state="confirmed" />)}</i>
          </button>
        ))}
      </div>

      <section className="hero" key={shown.day}>
        {shown.planned.map((p) => <Session key={`${p.number} ${p.id}`} planned={p} today={data.today} say={say} />)}
        {shown.moved.map((x) => <Moved key={x.id} item={x} />)}
        {taken && !free && shown.day === data.today && <button className="put-back" onClick={putBack}>{t.day.put_back}</button>}
        {free && !data.active_today && choose}
        {extra.map((e) => <Done key={e.id} entry={e} />)}
        {free && data.active_today && choose}
        {!free && !shown.planned.length && !shown.moved.length && !extra.length && <article><h2>{shown.day < data.today ? t.nothing_noted : t.nothing_planned}</h2></article>}
      </section>

      <Going events={data.events} day={shown.day} />
      {shown.day === data.today && <Direction />}

      <section className="rows">
        {sessions.length > 0 && (
          <div>
            <Ring told={told} supposed={supposed} total={sessions.length} />
            <p><b className="count">{t.count_of(told + supposed, sessions.length)}</b><span className="note">{t.sessions_this_week(sessions.length, supposed)}</span></p>
          </div>
        )}
        {data.this_week.filter((p) => !inFull || !meant(p, data.today)).map((p) => (
          <div key={`${p.number} ${p.id}`}>
            <a href={linkTo(p)}><Dot state={p.state} /><p><b>{p.title}</b><span className="note">{said(p)}{p.state === "planned" && `, ${t.any_time_until(weekday(p.end))}`}</span></p></a>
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
    </>
  );
}
