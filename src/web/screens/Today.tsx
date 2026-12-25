import { useEffect, useState } from "react";
import type { Carded } from "../../server/data/model.ts";
import type { PageData } from "../../server/page/page.ts";
import type { SourceStatus } from "../../server/sources/index.ts";
import { addDays } from "../../server/time.ts";
import type { WeekItem } from "../../server/training/session.ts";
import { api, capital, dayMonth, spoken, useApi, weekday, weekdayDay, weekdayLetter } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { change, isOff, linkTo } from "../lib/week.ts";
import { Direction } from "../parts/Direction.tsx";
import { Going, Next, Span } from "../parts/Events.tsx";
import { Views } from "../parts/Views.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Alert, Dot, Ring, Waiting } from "../ui/State.tsx";
import { Text } from "../ui/Text.tsx";
import { Choices, type Say, SayActions, Tick, useSaid } from "./Session.tsx";
import { Welcome } from "./Start.tsx";

/** Nobody waits for an optional session: until it is done, it is only possible. */
const said = (p: WeekItem) =>
  [p.silence === "optional" && (p.state === "planned" || p.state === "unknown") ? t.program.optional : capital(t.states[p.state]), !isOff(p) && change(p)].filter(Boolean).join(" · ");

/** What there is to do. What will not take place that day stays, smaller, with its reason. */
function SessionCard({ planned: p, today, say, moved = false }: { planned: WeekItem; today: string; say: Say; moved?: boolean }) {
  const size = p.exercises.length;
  if (moved || isOff(p))
    return (
      <a className="off" href={linkTo(p)}>
        <span><span className="state">{moved ? t.week.moved_to(weekday(p.start)) : said(p)}</span><b>{p.title}</b>{p.why && <span className="note">{p.why}</span>}</span>
        <Icon name="next" />
      </a>
    );
  return (
    <article className="hero">
      <p className="state"><Dot state={p.state} /> {[said(p), p.time, p.duration].filter(Boolean).join(" · ")}</p>
      <h2>{p.title}</h2>
      {(p.why || p.aim || p.content) && <p className="note short">{p.why || p.aim || plain(p.content)}</p>}
      {p.chosen === null && <Choices planned={p} />}
      <SayActions planned={p} today={today} say={say} />
      {(size > 0 || p.content) && <a className="open" href={linkTo(p)}>{t.session.see}{size > 1 && <small>{t.session.size(size)}</small>}<Icon name="next" /></a>}
    </article>
  );
}

/** The words alone: how they are laid out is for the activity itself. */
const plain = (text: string) => text.replace(/[*_#`]+/g, "").replace(/^\s*- /, "").replace(/\s*\n+\s*(- )?/g, " · ").trim();

const EFFORT = ["min", "h", "km", "m"];

/** One thing noted, in a line or two. The rest of the words opens under it. */
function Noted({ entry: e }: { entry: Carded }) {
  const icon = e.measures.some((m) => EFFORT.includes(m.unit)) ? "check" : e.measures.length ? "trends" : "known";
  const line = (
    <>
      <i><Icon name={icon} /></i>
      <span><span className="note">{[capital(e.type), e.time].filter(Boolean).join(" · ")}</span><b>{e.title}</b>{e.card.length > 0 && <span className="figures-line">{e.card.map(spoken).join(" · ")}</span>}</span>
    </>
  );
  return e.text ? <details><summary>{line}<Icon name="next" /></summary><Text>{e.text}</Text></details> : <div>{line}</div>;
}

const dayName = (day: string, today: string) =>
  ({ [today]: t.today, [addDays(today, 1)]: t.tomorrow, [addDays(today, -1)]: t.yesterday })[day] ?? capital(weekday(day));

const freshness = (sources: SourceStatus[]) => sources.map((s) => s.last_ok).join();

/** The page shows what it knows at once, then again if a source has more, and goes on while the past is coming in. */
function useSync(sources: SourceStatus[] | undefined, reload: () => void) {
  const filling = sources?.some((s) => s.history_from) ?? false;
  const synced = sources?.some((s) => s.connected) ? freshness(sources) : undefined;
  useEffect(() => {
    if (synced === undefined) return;
    const sync = () => api<SourceStatus[]>("sources/sync", { method: "POST" }).then((s) => freshness(s) !== synced && reload(), () => {});
    void sync();
    if (!filling) return;
    const timer = setInterval(sync, 125_000);
    return () => clearInterval(timer);
  }, [synced, filling, reload]);
}

export function Today() {
  const { data, error, reload } = useApi<PageData>("page");
  const { say, error: refused } = useSaid(reload);
  const [chosen, setChosen] = useState<string | null>(null);
  useSync(data?.sources, reload);
  if (!data) return <Waiting data={data} error={error} />;
  if (data.fresh) return <Welcome />;
  const shown = data.week.find((d) => d.day === chosen) ?? data.week.find((d) => d.day === data.today)!;
  const isToday = shown.day === data.today;
  // What answers a planned item already shows with it.
  const extra = shown.entries.filter((e) => !shown.planned.some((p) => p.id === e.planned_id));
  // Meals fill no day.
  const rest = !shown.planned.some((p) => p.silence !== "unknown") && !shown.moved.length && shown.day >= data.today && !(isToday && data.active_today);
  return (
    <>
      <header>
        <p>{capital(dayMonth(shown.day))}</p>
        <h1>{dayName(shown.day, data.today)}</h1>
        <Going events={data.events} day={shown.day} />
      </header>
      <Alert>{error ?? refused}</Alert>

      <Strip data={data} shown={shown.day} onChoose={setChosen} />

      <div key={shown.day} className="agenda">
        {shown.planned.map((p) => <SessionCard key={`${p.number} ${p.id}`} planned={p} today={data.today} say={say} />)}
        {shown.moved.map((p) => <SessionCard key={p.id} planned={p} today={data.today} say={say} moved />)}
        {rest && <div className="off"><span><b>{t.day.rest}</b><span className="note">{t.day.rest_note}</span></span></div>}
      </div>

      {extra.length > 0 && (
        <section className="noted">
          <h3>{isToday ? t.day.noted_today : t.day.noted}</h3>
          {extra.map((e) => <Noted key={e.id} entry={e} />)}
        </section>
      )}
      {!extra.length && !shown.planned.length && !shown.moved.length && shown.day < data.today && <section><p className="note">{t.nothing_noted}</p></section>}

      <div className="board">
        <div className="side">
          {isToday && <Direction />}
          <ThisWeek data={data} isToday={isToday} say={say} />
        </div>

        <Views views={data.views} />
      </div>
    </>
  );
}

function Strip({ data, shown, onChoose }: { data: PageData; shown: string; onChoose: (day: string) => void }) {
  return (
    <div className="week">
      {data.week.map(({ day, planned, entries }) => (
        <button
          key={day} onClick={() => onChoose(day)} aria-pressed={day === shown} aria-current={day === data.today ? "date" : undefined}
          aria-label={`${weekdayDay(day)}, ${[...planned.map((p) => `${p.title} ${t.states[p.state]}`), ...entries.map((e) => e.title)].join(", ") || t.nothing_planned}`}
        >
          <span>{weekdayLetter(day)}</span>
          <b>{Number(day.slice(8))}</b>
          <i>{planned.slice(0, 3).map((p) => <Dot key={`${p.number} ${p.id}`} state={p.state} />)}{!planned.length && entries.slice(0, 3).map((e) => <Dot key={e.id} state="confirmed" />)}</i>
        </button>
      ))}
      <Span events={data.events} from={data.week[0]!.day} />
    </div>
  );
}

/** How the week goes, what can still be done in it, and tomorrow. */
function ThisWeek({ data, isToday, say }: { data: PageData; isToday: boolean; say: Say }) {
  // Meals have no "done", and an optional session only counts once done.
  const sessions = data.week.flatMap((d) => d.planned).concat(data.this_week).filter((p) => (p.silence === "done" && !isOff(p)) || (p.silence === "optional" && p.state === "confirmed"));
  const [told, supposed] = (["confirmed", "supposed"] as const).map((s) => sessions.filter((p) => p.state === s).length) as [number, number];
  return (
    <section className="rows">
      {sessions.length > 0 && (
        <div>
          <Ring told={told} supposed={supposed} total={sessions.length} />
          <p><b className="count">{t.count_of(told + supposed, sessions.length)}</b><span className="note">{t.sessions_this_week(sessions.length, supposed)}</span></p>
        </div>
      )}
      {data.this_week.map((p) => (
        <div key={`${p.number} ${p.id}`}>
          <a href={linkTo(p)}><Dot state={p.state} /><p><b>{p.title}</b><span className="note">{said(p)}{p.state === "planned" && `, ${t.any_time_until(weekday(p.end))}`}</span></p></a>
          <Tick planned={p} today={data.today} say={say} />
        </div>
      ))}
      {isToday && (
        <>
          {!data.planned_tomorrow.length && <div><p><span className="note">{t.tomorrow}</span><b>{t.nothing_planned}</b></p></div>}
          {data.planned_tomorrow.map((p) => (
            <div key={`${p.number} ${p.id}`}>
              <a href={linkTo(p)}><p><span className="note">{[t.tomorrow, p.time ?? p.agreed?.when].filter(Boolean).join(" · ")}</span><b>{p.title}</b></p><Icon name="next" /></a>
            </div>
          ))}
          <Next events={data.events} today={data.today} />
        </>
      )}
    </section>
  );
}
