import { useEffect, useState } from "react";
import type { Carded, Meeting, Morning } from "../../server/data/model.ts";
import type { PageData } from "../../server/page/page.ts";
import type { SourceStatus } from "../../server/sources/index.ts";
import { addDays, weekStart } from "../../server/time.ts";
import type { WeekItem } from "../../server/training/session.ts";
import { possibleDays, stateOf } from "../../server/training/days.ts";
import { api, capital, dayMonth, spoken, useApi, useKept, weekday, weekdayDay, weekdayLetter } from "../lib/client.ts";
import { changed } from "../lib/answers.ts";
import { t } from "../lib/language.ts";
import { linkTo } from "../lib/week.ts";
import { plain } from "../lib/words.ts";
import { Calories } from "../parts/Calories.tsx";
import { Direction } from "../parts/Direction.tsx";
import { EntryRow } from "../parts/EntryRow.tsx";
import { Going } from "../parts/Events.tsx";
import { SessionRows } from "../parts/SessionRows.tsx";
import { Views } from "../parts/Views.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Alert, Dot, Waiting } from "../ui/State.tsx";
import { Choices, type Say, SayActions, useSaid } from "./Session.tsx";
import { Welcome } from "./Start.tsx";

/** Nobody waits for an optional session: until it is done, it is only possible. */
const said = (p: WeekItem, today: string) =>
  p.silence === "optional" && p.state === "planned" && stateOf(p, today) === "planned" ? t.program.optional : capital(t.states[stateOf(p, today)]);

/** What there is to do. */
function SessionCard({ planned: p, today, say }: { planned: WeekItem; today: string; say: Say }) {
  const size = p.exercises.length;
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
function DoneCard({ entry: e }: { entry: Carded }) {
  return (
    <article className="hero">
      <p className="state"><Dot state="confirmed" /> {[capital(t.states.confirmed), e.time].filter(Boolean).join(" · ")}</p>
      <h2>{e.name}</h2>
      {e.card.length > 0 && <p className="did">{e.card.map(spoken).join(" · ")}</p>}
      {e.text && <p className="note short">{plain(e.text)}</p>}
      <a className="open" href={`#entry-${e.id}`}>{t.session.see}<Icon name="next" /></a>
    </article>
  );
}

/** What was noted that day. What answers a planned item already shows with it. */
const beside = ({ planned, entries }: PageData["week"][number]) => entries.filter((e) => !planned.some((p) => !p.note && p.id !== null && p.id === e.planned_id));

const isOpen = (p: WeekItem, today: string) =>
  stateOf(p, today) === "planned" && possibleDays(p, weekStart(today)).includes(today);

const dayName = (day: string, today: string) =>
  ({ [today]: t.today, [addDays(today, 1)]: t.tomorrow, [addDays(today, -1)]: t.yesterday })[day] ?? capital(weekday(day));

const freshness = (sources: SourceStatus[]) => sources.map((s) => s.last_ok).join();

/** The page shows what it knows at once, then again if a source has more, and goes on while the past is coming in. */
function useSync(sources: SourceStatus[] | undefined, reload: () => void) {
  const filling = sources?.some((s) => s.history_from) ?? false;
  const synced = sources?.some((s) => s.connected) ? freshness(sources) : undefined;
  useEffect(() => {
    if (synced === undefined) return;
    const sync = () => api<SourceStatus[]>("sources/sync", { method: "POST" }).then((s) => freshness(s) !== synced && (changed(api), reload()), () => {});
    void sync();
    if (!filling) return;
    const timer = setInterval(sync, 125_000);
    return () => clearInterval(timer);
  }, [synced, filling, reload]);
}

export function Today() {
  const { data, error, reload } = useApi<PageData>("page");
  const { say, error: refused } = useSaid(reload);
  const [chosen, setChosen] = useKept<string | null>("today", null);
  useSync(data?.sources, reload);
  if (!data) return <Waiting data={data} error={error} />;
  if (data.fresh) return <Welcome />;
  const shown = data.week.find((d) => d.day === chosen) ?? data.week.find((d) => d.day === data.today)!;
  const isToday = shown.day === data.today;
  const extra = beside(shown);
  const activities = extra.filter((e) => e.activity);
  const notes = extra.filter((e) => !e.activity);
  // Not only that day: a line each, as in the program.
  const open = isToday ? data.this_week.filter((p) => isOpen(p, data.today)) : [];
  const free = open.filter((p) => !p.note);
  const sessions = shown.planned.filter((p) => !p.note);
  const reminders = [...shown.planned, ...open].filter((p) => p.note && p.state === "planned");
  const empty = !sessions.length && !free.length && !activities.length;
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
        {sessions.map((p) => {
          const entry = shown.entries.find((e) => p.id !== null && e.planned_id === p.id);
          return entry ? <DoneCard key={entry.id} entry={entry} /> : <SessionCard key={`${p.number} ${p.id}`} planned={p} today={data.today} say={say} />;
        })}
        {activities.map((e) => <DoneCard key={e.id} entry={e} />)}
        {free.length > 0 && <section className="sessions"><SessionRows items={free} monday={data.week[0]!.day} today={data.today} /></section>}
        {empty && shown.day >= data.today && !(isToday && data.active_today) && <div className="off"><span><b>{t.day.rest}</b></span></div>}
        {reminders.length > 0 && <section className="sessions"><h3>{t.week.notes_title}</h3><SessionRows items={reminders} monday={data.week[0]!.day} today={data.today} /></section>}
      </div>

      <Calories key={`calories ${shown.day}`} day={shown.day} />

      {empty && !notes.length && shown.day < data.today && <section><p className="note">{t.nothing_noted}</p></section>}

      {notes.length > 0 && (
        <section key={`notes ${shown.day}`} className="entries folded">
          <details>
            <summary><b>{isToday ? t.day.noted_today : t.day.noted}</b><small>{notes.length}</small><Icon name="next" /></summary>
            {notes.map((e) => <EntryRow key={e.id} entry={e} />)}
          </details>
        </section>
      )}

      <div className="board">
        <Direction />
        <Views views={data.views} />
      </div>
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

/** What fits under a day. */
const DOTS = 3;

/** One dot for one session, planned or not. */
function Strip({ data, shown, onChoose }: { data: PageData; shown: string; onChoose: (day: string) => void }) {
  return (
    <div className="week">
      {data.week.map((of) => {
        const { day } = of;
        const sessions = [
          ...of.planned.filter((p) => !p.note).map((p) => ({ key: `${p.number} ${p.id}`, title: p.title, state: stateOf(p, data.today) })),
          ...beside(of).filter((e) => e.activity).map((e) => ({ key: `entry ${e.id}`, title: e.name, state: "confirmed" as const })),
        ];
        return (
          <button
            key={day} onClick={() => onChoose(day)} aria-pressed={day === shown} aria-current={day === data.today ? "date" : undefined}
            aria-label={`${weekdayDay(day)}, ${sessions.map((x) => `${x.title} ${t.states[x.state]}`).join(", ") || t.nothing_planned}`}
          >
            <span>{weekdayLetter(day)}</span>
            <b>{Number(day.slice(8))}</b>
            <i>{sessions.slice(0, DOTS).map((x) => <Dot key={x.key} state={x.state} />)}</i>
          </button>
        );
      })}
    </div>
  );
}
