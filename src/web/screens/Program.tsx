import { type ReactNode, useState } from "react";
import { addDays } from "../../server/time.ts";
import type { Program as Agreed } from "../../server/training/program.ts";
import type { Week, WeekItem } from "../../server/training/session.ts";
import { stateOf } from "../../server/training/days.ts";
import { capital, localToday, shortDay, shortWeekday, useApi, weekday } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { change, dayAt, daysIn, isDone, isOff, linkTo } from "../lib/week.ts";
import { During } from "../parts/Events.tsx";
import { Goals } from "../parts/Goals.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Alert, Waiting } from "../ui/State.tsx";
import { Grid, Text } from "../ui/Text.tsx";
import { type Say, Tick, tickable, useSaid } from "./Session.tsx";

type Session = NonNullable<Agreed["sessions"]>[number];
type Phase = NonNullable<Agreed["phases"]>[number];

/** Past this many sessions in a week, choosing a sport helps. */
const MANY = 8;

const SCREENS = ["program", "next", "agreed"] as const;

/** This week as it really goes, the next one, then what they come from. */
export function Program({ shown }: { shown: (typeof SCREENS)[number] }) {
  return (
    <>
      <header><h1>{t.tabs.program}</h1></header>
      <div className="segments" role="group">
        {SCREENS.map((name) => <a key={name} href={`#${name}`} aria-current={name === shown}>{t.week[name]}</a>)}
      </div>
      {shown === "agreed" ? <Base /> : <Sessions key={shown} next={shown === "next"} />}
    </>
  );
}

/** What is meant for every week. How it was built stays one tap away. */
function Base() {
  const { data, error } = useApi<Agreed | null>("program");
  const phase = data?.phases?.[currentPhase(data.phases)];
  const groups = [...Map.groupBy((data?.sessions ?? []).map((agreed, i) => ({ agreed, number: i + 1 })), (x) => x.agreed.group ?? "")];
  return (
    <>
      <Waiting data={data} error={error} />
      {phase && <p className="lead">{[phase.title, phase.to && t.program.span(undefined, shortDay(phase.to))].filter(Boolean).join(", ")}</p>}
      {groups.map(([name, found]) => (
        <section key={name} className="sessions">
          {name && <h3>{name}</h3>}
          {found.map(({ agreed, number }) => (
            <div key={number}>
              <a href={`#session-${number}`}>
                <DayMark days={[...(agreed.days ?? []), ...(agreed.or_days ?? [])]} choice={!!agreed.or_days} />
                <span><b>{agreed.title}</b><span className="note">{about(agreed, agreed.exercises?.length ?? 0) || t.session.any_day}</span></span>
                <Icon name="next" />
              </a>
            </div>
          ))}
        </section>
      ))}
      {data !== undefined && <Goals />}
      {data === null && <section><h3>{t.program.empty_title}</h3><p>{t.program.empty}</p></section>}
      {data && (
        <>
          <h2 className="group">{t.program.details}</h2>
          <section className="documents">
            <Fold title={t.program.agreed} note={data.title}>
              {data.summary && <Text>{data.summary}</Text>}
              {data.phases && <Phases phases={data.phases} />}
              {(data.from || data.to) && <p className="note">{t.program.span(data.from && shortDay(data.from), data.to && shortDay(data.to))}</p>}
            </Fold>
            {data.blocks?.map((b, i) => (
              <Fold key={i} title={b.title}>
                {b.type === "text" && <Text>{b.body}</Text>}
                {b.type === "list" && <ul className="plain">{b.items.map((x, n) => <li key={n}>{x}</li>)}</ul>}
                {b.type === "table" && <Grid columns={b.columns} rows={b.rows} />}
              </Fold>
            ))}
            {data.changes.length > 0 && (
              <Fold title={t.program.changes} note={capital(shortDay(data.changes[0]!.at.slice(0, 10)))}>
                <ul className="plain changes">{data.changes.map((c, i) => <li key={i}><span className="note">{capital(shortDay(c.at.slice(0, 10)))}</span>{c.why}</li>)}</ul>
              </Fold>
            )}
          </section>
        </>
      )}
    </>
  );
}

function Fold({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  return (
    <details>
      <summary><span><b>{title}</b>{note && <span className="note">{note}</span>}</span><Icon name="next" /></summary>
      {children}
    </details>
  );
}

const currentPhase = (phases: Phase[]) => phases.findLastIndex((p) => p.from !== undefined && p.from <= localToday() && (!p.to || p.to >= localToday()));

function Phases({ phases }: { phases: Phase[] }) {
  const day = localToday();
  const current = currentPhase(phases);
  const [chosen, setChosen] = useState<number | null>(null);
  const shown = chosen ?? (current < 0 ? 0 : current);
  const { title, from, to, text } = phases[shown]!;
  return (
    <div className="phases">
      <ol>
        {phases.map((p, i) => (
          <li key={i}><button aria-pressed={i === shown} aria-label={p.title} className={i === current ? "now" : p.to && p.to < day ? "past" : undefined} onClick={() => setChosen(i)} /></li>
        ))}
      </ol>
      <p><b>{title}</b> <span className="note">{[shown === current && t.program.now, (from || to) && t.program.span(from && shortDay(from), to && shortDay(to))].filter(Boolean).join(" · ")}</span></p>
      {text && <Text>{text}</Text>}
    </div>
  );
}

const firstDay = (x: WeekItem) => daysIn(x)[0] ?? 8;
/** No day is set: what is free within the week has its own place, after the rest. */
const isFree = (x: WeekItem) => !daysIn(x).length;

/** Everything there is to do that week, whatever the day, and what is not as usual. */
function Sessions({ next }: { next: boolean }) {
  const { data, error: failed, reload } = useApi<Week>(next ? "week?next=1" : "week");
  const { say, error } = useSaid(reload);
  const [chosen, setChosen] = useState("");
  if (!data) return <Waiting data={data} error={failed} />;
  const types = [...Map.groupBy(data.items.filter((x) => x.type && !x.note), (x) => x.type.toLowerCase())];
  const items = data.items.filter((x) => !chosen || x.type.toLowerCase() === chosen).toSorted((a, b) => firstDay(a) - firstDay(b));
  const sessions = items.filter((x) => !x.note);
  const groups = [
    ...Map.groupBy(sessions.filter((x) => !isFree(x)), (x) => x.agreed?.group ?? ""),
    [t.week.free_title, sessions.filter(isFree)] as const,
    [t.week.notes_title, items.filter((x) => x.note)] as const,
  ].filter(([, found]) => found.length);
  const changed = data.items.filter((x) => !x.note && change(x)).length;
  return (
    <>
      <p className="lead">{[t.range(shortDay(data.from), shortDay(addDays(data.from, 6))), data.program && t.week.changed(changed)].filter(Boolean).join(" · ")}</p>
      {types.length > 1 && data.items.length > MANY && (
        <div className="chips">
          {[["", data.items.filter((x) => !x.note)] as const, ...types].map(([type, found]) => <button key={type} aria-pressed={chosen === type} onClick={() => setChosen(type)}>{type ? capital(found[0]!.type) : t.all} <small>{found.length}</small></button>)}
        </div>
      )}
      <Alert>{error || failed}</Alert>
      {!items.length && <section><p className="note">{t.nothing_planned}</p></section>}
      {groups.map(([name, found]) => (
        <section key={name} className="sessions">
          {name && <h3>{name}</h3>}
          {found.map((x) => <Row key={`${x.number} ${x.id} ${x.start}`} item={x} monday={data.from} today={data.today} say={say} />)}
        </section>
      ))}
      <During from={data.from} today={data.today} />
    </>
  );
}

/** A title often names its sport already, in full or not. */
const says = (title: string, type: string) => title.toLowerCase().includes(type.toLowerCase().slice(0, 4));
const about = (s: Pick<Session, "title" | "type" | "optional" | "when" | "duration" | "times">, size: number) =>
  [s.optional && t.program.optional, s.type && !says(s.title, s.type) && capital(s.type), !s.optional && s.when, s.duration, size > 3 && t.session.size(size), s.times && s.times > 1 && t.program.times(s.times)].filter(Boolean).join(" · ");

/** `choice`: one of these days, not all of them. */
function DayMark({ days, choice }: { days: number[]; choice: boolean }) {
  const names = days.map((d) => shortWeekday(dayAt(d)).replace(".", ""));
  const lines = !days.length || (choice && days.length > 3) ? [t.week.free] : days.length > 3 ? [`${days.length}×`] : names.map((name, i) => (choice && i ? `${t.program.or.trim()} ${name}` : name));
  return <i className={days.length ? "day" : "day free"} aria-hidden="true">{lines.map((x) => <span key={x}>{x}</span>)}</i>;
}

/** When, in words, for what has no day of its own. */
const whenOf = (x: WeekItem, monday: string) =>
  x.agreed?.when ? undefined : x.start <= monday && x.end >= addDays(monday, 6) ? t.week.any_day : t.week.between(weekday(x.start), weekday(x.end));

function Row({ item, monday, today, say }: { item: WeekItem; monday: string; today: string; say: Say }) {
  const { title, type, agreed } = item;
  const state = stateOf(item, today);
  const [done, off] = [isDone(item), isOff(item)];
  const missed = state === "not_done";
  const optional = !done && !missed && !item.note && item.silence === "optional";
  const said = change(item) || (state === "supposed" || state === "not_done" || state === "unknown" ? capital(t.states[state]) : "");
  const tick = tickable(item, today) && !off;
  return (
    <div className={done ? "done" : off || missed ? "off" : undefined}>
      <a href={linkTo(item)}>
        <DayMark days={daysIn(item)} choice={item.start !== item.end} />
        <span>
          <b>{title}</b>
          {(said || item.why) && <span className={change(item) || item.why ? "changed" : "note"}>{[said, item.why].filter(Boolean).join(" · ")}</span>}
          {!off && <span className="note">{[!done && !missed && isFree(item) && whenOf(item, monday), about({ ...agreed, title, type: item.note ? "" : type, optional, duration: item.duration ?? undefined, when: done || missed ? undefined : agreed?.when }, item.exercises.length)].filter(Boolean).join(" · ")}</span>}
        </span>
        {!tick && <Icon name="next" />}
      </a>
      {tick && <Tick planned={item} today={today} say={say} />}
    </div>
  );
}
