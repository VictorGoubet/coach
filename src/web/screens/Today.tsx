import { useEffect, useState } from "react";
import type { Carded, Meeting, Morning } from "../../server/data/model.ts";
import type { PageData } from "../../server/page/page.ts";
import type { SourceStatus } from "../../server/sources/index.ts";
import { addDays, dayNumber } from "../../server/time.ts";
import type { WeekItem } from "../../server/training/session.ts";
import { lastDay, stateOf } from "../../server/training/days.ts";
import { api, capital, dayMonth, spoken, useApi, weekday, weekdayDay, weekdayLetter } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { change, daysIn, isOff, linkTo } from "../lib/week.ts";
import { Direction } from "../parts/Direction.tsx";
import { Going, Span } from "../parts/Events.tsx";
import { Noted } from "../parts/Noted.tsx";
import { Views } from "../parts/Views.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Alert, Dot, Waiting } from "../ui/State.tsx";
import { Choices, type Say, SayActions, Tick, useSaid } from "./Session.tsx";
import { Welcome } from "./Start.tsx";

/** Nobody waits for an optional session: until it is done, it is only possible. */
const said = (p: WeekItem, today: string) =>
  [p.silence === "optional" && p.state === "planned" && stateOf(p, today) === "planned" ? t.program.optional : capital(t.states[stateOf(p, today)]), !isOff(p) && change(p)].filter(Boolean).join(" · ");

/** What there is to do. What will not take place that day stays, smaller, with its reason. */
function SessionCard({ planned: p, today, say, moved = false }: { planned: WeekItem; today: string; say: Say; moved?: boolean }) {
  const size = p.exercises.length;
  if (moved || isOff(p))
    return (
      <a className="off" href={linkTo(p)}>
        <span><span className="state">{moved ? t.week.moved_to(weekday(p.start)) : said(p, today)}</span><b>{p.title}</b>{p.why && <span className="note">{p.why}</span>}</span>
        <Icon name="next" />
      </a>
    );
  return (
    <article className="hero">
      <p className="state"><Dot state={stateOf(p, today)} /> {[said(p, today), p.time, p.duration].filter(Boolean).join(" · ")}</p>
      <h2>{p.title}</h2>
      {(p.why || p.aim || p.content) && <p className="note short">{p.why || p.aim || plain(p.content)}</p>}
      {p.chosen === null && <Choices planned={p} />}
      <SayActions planned={p} today={today} say={say} />
      {(size > 0 || p.content) && <a className="open" href={linkTo(p)}>{t.session.see}{size > 1 && <small>{t.session.size(size)}</small>}<Icon name="next" /></a>}
    </article>
  );
}

/** What was done, planned or not: what it was called, its figures, and all of it one tap away. */
function DoneCard({ entry: e, planned: p }: { entry: Carded; planned?: WeekItem | undefined }) {
  return (
    <article className="hero">
      <p className="state"><Dot state="confirmed" /> {[capital(t.states.confirmed), p && change(p), e.time].filter(Boolean).join(" · ")}</p>
      <h2>{p?.title ?? e.title}</h2>
      {e.card.length > 0 && <p className="did">{e.card.map(spoken).join(" · ")}</p>}
      {e.text && <p className="note short">{plain(e.text)}</p>}
      <a className="open" href={`#entry-${e.id}`}>{t.session.see}<Icon name="next" /></a>
    </article>
  );
}

/** Free within the week, and possible today. */
function FreeCard({ planned: p, today, say }: { planned: WeekItem; today: string; say: Say }) {
  return (
    <div className="off">
      <a href={linkTo(p)}><span className="state">{capital(t.any_time_until(weekday(lastDay(p))))}</span><b>{p.title}</b></a>
      <Tick planned={p} today={today} say={say} />
    </div>
  );
}
const isOpen = (p: WeekItem, today: string) =>
  stateOf(p, today) === "planned" && p.start <= today && (!daysIn(p).length || daysIn(p).includes(dayNumber(today)));

/** The words alone: how they are laid out is for the activity itself. */
const plain = (text: string) => text.replace(/[*_#`]+/g, "").replace(/^\s*- /, "").replace(/\s*\n+\s*(- )?/g, " · ").trim();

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
  const activities = extra.filter((e) => e.activity);
  const notes = extra.filter((e) => !e.activity);
  const free = isToday ? data.this_week.filter((p) => isOpen(p, data.today)) : [];
  const empty = !shown.planned.length && !shown.moved.length && !activities.length && !free.length;
  return (
    <>
      <header>
        <p>{capital(dayMonth(shown.day))}</p>
        <h1>{dayName(shown.day, data.today)}</h1>
        <Going events={data.events} day={shown.day} />
      </header>
      <Alert>{error ?? refused}</Alert>

      {data.meeting && <FirstMeeting {...data.meeting} />}

      <Strip data={data} shown={shown.day} onChoose={setChosen} />

      <div key={shown.day} className="agenda">
        {isToday && data.morning && !data.morning.undone && <Decided morning={data.morning} reload={reload} />}
        {shown.planned.map((p) => {
          const entry = shown.entries.find((e) => p.id !== null && e.planned_id === p.id);
          return entry ? <DoneCard key={entry.id} entry={entry} planned={p} /> : <SessionCard key={`${p.number} ${p.id}`} planned={p} today={data.today} say={say} />;
        })}
        {activities.map((e) => <DoneCard key={e.id} entry={e} />)}
        {shown.moved.map((p) => <SessionCard key={p.id} planned={p} today={data.today} say={say} moved />)}
        {free.map((p) => <FreeCard key={`${p.number} ${p.id}`} planned={p} today={data.today} say={say} />)}
        {empty && shown.day >= data.today && !(isToday && data.active_today) && <div className="off"><span><b>{t.day.rest}</b></span></div>}
      </div>

      {empty && !notes.length && shown.day < data.today && <section><p className="note">{t.nothing_noted}</p></section>}

      <div className="board">
        <div className="side"><Direction /></div>
        <Views views={data.views} />
      </div>

      {notes.length > 0 && (
        <section key={`notes ${shown.day}`} className="noted folded">
          <details>
            <summary><b>{isToday ? t.day.noted_today : t.day.noted}</b><small>{notes.length}</small><Icon name="next" /></summary>
            {notes.map((e) => <Noted key={e.id} entry={e} />)}
          </details>
        </section>
      )}
    </>
  );
}

/** How far the first meeting went. It goes on in the conversation, never here. */
function FirstMeeting({ topics, count }: Meeting) {
  return (
    <section className="meeting">
      <h3>{t.meeting.title}<small>{t.meeting.count(count, topics.length)}</small></h3>
      <progress value={count} max={topics.length} aria-label={t.meeting.title} />
      <p>{topics.map((x) => <span key={x.key} className={x.state ?? ""}>{x.state === "done" && <Icon name="check" />}{t.meeting.topics[x.key]}</span>)}</p>
      <p className="note">{count < topics.length ? t.meeting.go_on : t.meeting.close}</p>
    </section>
  );
}

/** What the coach decided this morning. They can take back what it changed, and nothing else. */
function Decided({ morning: { text, idea, can_undo }, reload }: { morning: Morning; reload: () => void }) {
  const [error, setError] = useState("");
  const undo = () => api("save", { method: "POST", body: { morning: { undo: true } } }).then(reload, (e: Error) => setError(e.message));
  return (
    <section>
      <h3>{t.morning.title}</h3>
      <p>{text}</p>
      <Alert>{error}</Alert>
      {can_undo && <div className="actions"><button onClick={undo}>{t.morning.undo}</button></div>}
      {idea && <p className="idea"><b>{t.morning.idea}</b><br />{idea} <span className="note">{t.morning.decide}</span></p>}
    </section>
  );
}

function Strip({ data, shown, onChoose }: { data: PageData; shown: string; onChoose: (day: string) => void }) {
  return (
    <div className="week">
      {data.week.map(({ day, planned, entries }) => (
        <button
          key={day} onClick={() => onChoose(day)} aria-pressed={day === shown} aria-current={day === data.today ? "date" : undefined}
          aria-label={`${weekdayDay(day)}, ${[...planned.map((p) => `${p.title} ${t.states[stateOf(p, data.today)]}`), ...entries.map((e) => e.title)].join(", ") || t.nothing_planned}`}
        >
          <span>{weekdayLetter(day)}</span>
          <b>{Number(day.slice(8))}</b>
          <i>{planned.slice(0, 3).map((p) => <Dot key={`${p.number} ${p.id}`} state={stateOf(p, data.today)} />)}{!planned.length && entries.slice(0, 3).map((e) => <Dot key={e.id} state="confirmed" />)}</i>
        </button>
      ))}
      <Span events={data.events} from={data.week[0]!.day} />
    </div>
  );
}
